/**
 * 正式版始终是可直接编辑的 Markdown。已发布文章的草稿和预约改稿分别以
 * { base, text } 保存，base 指向编辑时的正式版，避免外部改动被预约任务覆盖。
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { withContentLock } from '../../../scripts/content-lock.mjs';
import { atomicWrite, checkFileName } from './files';
import { contentRoot, postsDir, workingDir } from './paths';
import { createSnapshot, saveSnapshotText, readSnapshot, restoreSnapshot } from './history';
import { resetPostCache } from './posts';
import { isScheduled, publicationTime } from './publication';
import { postSchema, type PostData } from './schema';
import { defaultFileName, savePost, serializePost, type PostDraft } from './write';

export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const sourcePath = (id: string) => path.join(postsDir(), id + '.md');
const workPath = (id: string) => path.join(workingDir(), id + '.json');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
// 只保留摘要和生效时间，每次重读以检测外部修改。到期后仍然加锁并重读正式版和改稿。
const scheduleCache = new Map<string, { hash: string; due: number }>();
export class RevisionConflict extends Error {
  constructor(message = '此文已在别处更新，当前输入已保留。请对照最新版本再保存。') { super(message); }
}

function parseSource(text: string) {
  const { frontmatter, content } = parseFrontmatter(text, { frontmatter: 'remove' });
  return { data: postSchema.parse(frontmatter), body: content, extra: frontmatter as Record<string, unknown> };
}
function parseWork(raw: string) {
  const saved = JSON.parse(raw);
  if (!saved || !/^[0-9a-f]{64}$/.test(saved.base) || typeof saved.text !== 'string') {
    throw new Error('改稿格式不正确，请先导出备份并检查工作副本。');
  }
  return { text: saved.text as string, base: saved.base as string, ...parseSource(saved.text) };
}
async function readWork(id: string) {
  try { return await readFile(workPath(id), 'utf8'); }
  catch (error) { if (missing(error)) return null; throw error; }
}
export async function readEditor(id: string) {
  const invalid = checkFileName(id);
  if (invalid) throw new Error(invalid);
  const [text, raw] = await Promise.all([readFile(sourcePath(id), 'utf8'), readWork(id)]);
  const live = parseSource(text);
  const work = raw === null ? null : parseWork(raw);
  const base = digest(text);
  const revision = digest(base + ':' + (raw === null ? '' : digest(raw)));
  return { live, work, base, text, revision, conflict: !!work && work.base !== base };
}

export async function assertRevision(id: string, revision: string) {
  const editor = await readEditor(id);
  if (editor.revision !== revision) throw new RevisionConflict();
  return editor;
}

export async function changeLive(id: string, revision: string) {
  const state = await assertRevision(id, revision);
  if (state.work) throw new RevisionConflict('还有未处理的改稿，请先在编辑页发布或撤销改稿。');
  return state;
}

export async function restoreArticle(id: string, snapshotId: string, revision: string) {
  return withContentLock(contentRoot(), async () => {
    const { live, base } = await changeLive(id, revision);
    const snapshot = await readSnapshot(id, snapshotId);
    const { data } = parseSource(snapshot.content);
    const previousWork = ['previous-edit', 'discard-edit'].includes(snapshot.reason);
    if (previousWork || (!live.data.draft && !isScheduled(live.data) && (data.draft || isScheduled(data)))) {
      // 找回撤销/定时的改稿时一律作为草稿，避免旧预约无意中重新生效。
      const { body, extra } = parseSource(snapshot.content);
      const text = serializePost({ ...data, draft: true, publishAt: undefined }, body, extra);
      await atomicWrite(workPath(id), JSON.stringify({ base, text }) + '\n');
      return { slug: id, snapshotId, staged: true };
    }
    await restoreSnapshot(id, snapshotId);
    return { slug: id, snapshotId, staged: false };
  });
}

async function clearWorking(id: string) {
  try { await unlink(workPath(id)); }
  catch (error) { if (!missing(error)) throw error; }
}
export async function discardWorking(id: string, revision: string) {
  return withContentLock(contentRoot(), async () => {
    const { work } = await assertRevision(id, revision);
    if (work) {
      await saveSnapshotText(id, work.text, 'discard-edit');
      await clearWorking(id);
    }
  });
}

function withTimes(data: PostData, original?: PostData, now = new Date()): PostData {
  const createdAt = original?.createdAt ?? original?.date ?? now;
  const prior = original && !original.draft && !isScheduled(original)
    ? original.publishedAt ?? original.publishAt ?? original.date : undefined;
  const publishedAt = prior ?? (data.draft ? undefined :
    isScheduled(data) ? new Date(publicationTime(data)) : now);
  return { ...data, createdAt, publishedAt, updatedAt: now };
}
export async function createArticle(draft: PostDraft) {
  return withContentLock(contentRoot(), async () => {
    const fileName = draft.fileName?.trim() || defaultFileName(draft.data.title, draft.data.date);
    if (fileName === 'new') throw new Error('new 是新建页面的保留名称，请更换文件名。');
    if (checkFileName(fileName) || await readWork(fileName)) {
      throw new Error(checkFileName(fileName) ?? '该文件名仍有改稿，请使用其他文件名。');
    }
    return savePost({ ...draft, fileName, data: withTimes(draft.data) });
  });
}

/** 只有编辑器明确提交的版本号与磁盘内容一致，才允许写入。 */
export async function commitEdit(id: string, revision: string, draft: PostDraft, rebase = false) {
  return withContentLock(contentRoot(), async () => {
    const { live, work, base, conflict } = await assertRevision(id, revision);
    if (conflict && !rebase) throw new RevisionConflict('正式文件在改稿后发生变化，定时发布已暂停。请确认合并结果。');
    const data = withTimes({ ...draft.data, book: live.data.book }, live.data);
    const text = serializePost(data, draft.body, live.extra);
    const staged = !live.data.draft && !isScheduled(live.data) && (data.draft || isScheduled(data));
    if (work) await saveSnapshotText(id, work.text, 'previous-edit');
    if (staged) {
      await atomicWrite(workPath(id), JSON.stringify({ base, text }) + '\n');
    } else {
      await createSnapshot(id, 'save');
      await atomicWrite(sourcePath(id), text);
      if (work) await clearWorking(id);
      resetPostCache();
    }
    return { staged, data };
  });
}

/** 仅在到时后的第一次读取落盘。重新上锁核对，过期或冲突的预约永不自动覆盖。 */
export async function applyScheduledEdits(now = Date.now()) {
  const problems: {file: string; message: string}[] = [];
  let names: string[];
  try { names = await readdir(workingDir()); }
  catch (error) {
    if (missing(error)) scheduleCache.clear();
    if (!missing(error)) problems.push({ file: 'working', message: '无法读取改稿目录，请检查访问权限' });
    return problems;
  }
  const dir = workingDir();
  const present = new Set(names.filter(name => name.endsWith('.json')).map(name => path.join(dir, name)));
  for (const key of scheduleCache.keys()) if (!present.has(key)) scheduleCache.delete(key);
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (checkFileName(id)) continue;
    try {
      const raw = await readWork(id);
      if (!raw) continue;
      const key = path.join(dir, name);
      const hash = digest(raw);
      let schedule = scheduleCache.get(key);
      if (!schedule || schedule.hash !== hash) {
        const pending = parseWork(raw);
        schedule = { hash, due: pending.data.draft ? Infinity : publicationTime(pending.data) };
        scheduleCache.set(key, schedule);
      }
      if (schedule.due > now) continue;
      await withContentLock(contentRoot(), async () => {
        const { work, conflict, text } = await readEditor(id);
        if (!work || work.data.draft || publicationTime(work.data) > now) return;
        if (work.text === text) return clearWorking(id);
        if (conflict) throw new RevisionConflict('正式文件有改动，已暂停自动发布。请打开编辑器核对。');
        await createSnapshot(id, 'before-scheduled');
        await atomicWrite(sourcePath(id), work.text);
        resetPostCache();
        await clearWorking(id);
      });
    } catch (error) {
      problems.push({ file: 'working/' + name, message: (error as Error).message });
    }
  }
  return problems;
}

export async function workingStates() {
  const states = new Map<string, { data: PostData; body: string; conflict: boolean; revision: string }>();
  const names = await readdir(workingDir()).catch(() => [] as string[]);
  const files = names.filter(name => name.endsWith('.json'));
  const entries: Array<readonly [string, { data: PostData; body: string; conflict: boolean; revision: string }] | null> = [];
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const index = cursor++;
      const name = files[index];
      const id = name.slice(0, -5);
      try {
        const { work, conflict, revision } = await readEditor(id);
        entries[index] = work ? [id, { data: work.data, body: work.body, conflict, revision }] : null;
      } catch { /* scanPosts 已汇总损坏的改稿 */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker));
  for (const entry of entries) if (entry) states.set(entry[0], entry[1]);
  return states;
}
