/**
 * 本地文件快照与回收站（.history/snapshots 与 .history/trash）。
 *
 * 所有版本历史都保存在 CONTENT_DIR/.history/ 下（永不上传到服务器）：
 *   - snapshots/<slug>/<timestamp>--<reason>.md  每篇文章保留最近 30 份快照
 *   - trash/<slug>--<timestamp>.md               软删除进入回收站，可一键还原或彻底清除
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { atomicWrite, checkFileName, fileExists, moveFile } from './files';
import { historyDir, postsDir, trashDir } from './paths';
import { resetPostCache } from './posts';

export const MAX_SNAPSHOTS_PER_POST = 30;

export interface SnapshotInfo {
  id: string;
  slug: string;
  timestamp: string;
  createdAt: string;
  reason: string;
  size: number;
  filePath: string;
}

export interface SnapshotDetail extends SnapshotInfo {
  content: string;
}

export interface TrashInfo {
  id: string;
  slug: string;
  timestamp: string;
  deletedAt: string;
  title: string;
  category: string;
  size: number;
  filePath: string;
}

export interface TrashDetail extends TrashInfo {
  content: string;
}

function assertSafeSlug(slug: string): void {
  const err = checkFileName(slug);
  if (err) throw new Error(err);
}

function assertSafeEntryId(id: string, baseDir: string): string {
  if (!id || !id.endsWith('.md') || id.includes('/') || id.includes('\\') || id.includes('..')) {
    throw new Error('非法的历史记录文件名');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, id);
  if (path.basename(resolvedTarget) !== id || !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('非法的历史记录路径');
  }
  return resolvedTarget;
}

function sanitizeReason(reason: string | undefined): string {
  const cleaned = (reason ?? 'manual')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'snapshot';
}

function formatTimestamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function timestampToIso(ts: string): string {
  const match = ts.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+|-[0-9a-f]+)?$/);
  if (!match) return ts;
  return `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`;
}

async function uniqueFileName(dir: string, buildName: (ts: string) => string): Promise<string> {
  const baseTs = formatTimestamp();
  const primary = buildName(baseTs);
  if (!(await fileExists(path.join(dir, primary)))) return primary;
  for (let i = 1; i <= 99; i++) {
    const candidate = buildName(`${baseTs}-${String(i).padStart(2, '0')}`);
    if (!(await fileExists(path.join(dir, candidate)))) return candidate;
  }
  return buildName(`${baseTs}-${randomBytes(2).toString('hex')}`);
}

function parseSnapshotFileName(fileName: string): { timestamp: string; reason: string } {
  const stem = fileName.slice(0, -'.md'.length);
  const idx = stem.indexOf('--');
  if (idx === -1) return { timestamp: stem, reason: 'snapshot' };
  return { timestamp: stem.slice(0, idx), reason: stem.slice(idx + 2) || 'snapshot' };
}

function parseTrashFileName(fileName: string): { slug: string; timestamp: string } | null {
  const stem = fileName.slice(0, -'.md'.length);
  const idx = stem.lastIndexOf('--');
  if (idx <= 0) return null;
  const slug = stem.slice(0, idx);
  const timestamp = stem.slice(idx + 2);
  if (checkFileName(slug) !== null || !timestamp) return null;
  return { slug, timestamp };
}

function extractTrashSummary(raw: string, fallbackSlug: string): { title: string; category: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { title: fallbackSlug, category: '' };
  try {
    const parsed: unknown = parseYaml(match[1]);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { title: fallbackSlug, category: '' };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : fallbackSlug,
      category: typeof obj.category === 'string' ? obj.category : '',
    };
  } catch {
    return { title: fallbackSlug, category: '' };
  }
}

/** 清理超过 MAX_SNAPSHOTS_PER_POST 条的旧快照 */
async function pruneSnapshots(slugDir: string): Promise<void> {
  const entries = (await readdir(slugDir)).filter((name) => name.endsWith('.md') && !name.startsWith('.')).sort();
  if (entries.length <= MAX_SNAPSHOTS_PER_POST) return;
  const excess = entries.slice(0, entries.length - MAX_SNAPSHOTS_PER_POST);
  await Promise.all(excess.map((name) => unlink(path.join(slugDir, name)).catch(() => undefined)));
}

/**
 * 为指定文章创建快照。若当前文章文件不存在，返回 null。
 */
export async function createSnapshot(slug: string, reason = 'manual'): Promise<SnapshotInfo | null> {
  assertSafeSlug(slug);
  const postPath = path.join(postsDir(), `${slug}.md`);
  let raw: string;
  try {
    raw = await readFile(postPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  return saveSnapshotText(slug, raw, reason);
}

export async function saveSnapshotText(slug: string, raw: string, reason: string): Promise<SnapshotInfo> {
  assertSafeSlug(slug);
  const slugDir = path.join(historyDir(), slug);
  await mkdir(slugDir, { recursive: true });
  const safeReason = sanitizeReason(reason);
  const id = await uniqueFileName(slugDir, (ts) => `${ts}--${safeReason}.md`);
  const filePath = path.join(slugDir, id);

  await atomicWrite(filePath, raw);
  await pruneSnapshots(slugDir);

  const info = await stat(filePath);
  const parsed = parseSnapshotFileName(id);
  return {
    id,
    slug,
    timestamp: parsed.timestamp,
    createdAt: timestampToIso(parsed.timestamp),
    reason: parsed.reason,
    size: info.size,
    filePath,
  };
}

/** 列出指定文章的所有快照（按时间倒序，最新在前） */
export async function listSnapshots(slug: string): Promise<SnapshotInfo[]> {
  assertSafeSlug(slug);
  const slugDir = path.join(historyDir(), slug);
  let names: string[];
  try {
    names = await readdir(slugDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  const files = names.filter((name) => name.endsWith('.md') && !name.startsWith('.')).sort().reverse();
  const items: SnapshotInfo[] = [];
  for (const id of files) {
    const filePath = path.join(slugDir, id);
    try {
      const info = await stat(filePath);
      if (!info.isFile()) continue;
      const parsed = parseSnapshotFileName(id);
      items.push({
        id,
        slug,
        timestamp: parsed.timestamp,
        createdAt: timestampToIso(parsed.timestamp),
        reason: parsed.reason,
        size: info.size,
        filePath,
      });
    } catch {
      // 并发被清理时跳过
    }
  }
  return items;
}

/** 读取单条快照的元信息与完整内容 */
export async function readSnapshot(slug: string, snapshotId: string): Promise<SnapshotDetail> {
  assertSafeSlug(slug);
  const slugDir = path.join(historyDir(), slug);
  const filePath = assertSafeEntryId(snapshotId, slugDir);
  const [content, info] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
  const parsed = parseSnapshotFileName(snapshotId);
  return {
    id: snapshotId,
    slug,
    timestamp: parsed.timestamp,
    createdAt: timestampToIso(parsed.timestamp),
    reason: parsed.reason,
    size: info.size,
    filePath,
    content,
  };
}

/** 还原快照到正式文章文件（若当前文章存在，先为其创建一次还原前快照） */
export async function restoreSnapshot(
  slug: string,
  snapshotId: string,
): Promise<{ slug: string; snapshotId: string; filePath: string }> {
  const snapshot = await readSnapshot(slug, snapshotId);
  const targetPath = path.join(postsDir(), `${slug}.md`);
  if (await fileExists(targetPath)) {
    await createSnapshot(slug, 'before-restore');
  }
  await atomicWrite(targetPath, snapshot.content);
  resetPostCache();
  return { slug, snapshotId, filePath: targetPath };
}

/** 软删除：先打一份删除前快照，再把文章移入 .history/trash/ */
export async function movePostToTrash(
  slug: string,
): Promise<{ slug: string; trashId: string; trashPath: string }> {
  assertSafeSlug(slug);
  const srcPath = path.join(postsDir(), `${slug}.md`);
  if (!(await fileExists(srcPath))) {
    throw new Error(`找不到文章 ${slug}`);
  }

  await createSnapshot(slug, 'before-delete');

  const dir = trashDir();
  await mkdir(dir, { recursive: true });
  const trashId = await uniqueFileName(dir, (ts) => `${slug}--${ts}.md`);
  const trashPath = path.join(dir, trashId);
  await moveFile(srcPath, trashPath);
  resetPostCache();
  return { slug, trashId, trashPath };
}

/** 列出回收站中的文章（按删除时间倒序） */
export async function listTrash(): Promise<TrashInfo[]> {
  const dir = trashDir();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  const items: TrashInfo[] = [];
  for (const id of names) {
    if (!id.endsWith('.md') || id.startsWith('.')) continue;
    const parsed = parseTrashFileName(id);
    if (!parsed) continue;
    const filePath = path.join(dir, id);
    try {
      const [info, raw] = await Promise.all([stat(filePath), readFile(filePath, 'utf8')]);
      if (!info.isFile()) continue;
      const summary = extractTrashSummary(raw, parsed.slug);
      items.push({
        id,
        slug: parsed.slug,
        timestamp: parsed.timestamp,
        deletedAt: timestampToIso(parsed.timestamp),
        title: summary.title,
        category: summary.category,
        size: info.size,
        filePath,
      });
    } catch {
      // skip vanished entry
    }
  }

  items.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.id.localeCompare(a.id));
  return items;
}

/** 读取回收站条目详情 */
export async function readTrash(trashId: string): Promise<TrashDetail> {
  const dir = trashDir();
  const filePath = assertSafeEntryId(trashId, dir);
  const parsed = parseTrashFileName(trashId);
  if (!parsed) throw new Error('非法的回收站文件名');
  const [info, content] = await Promise.all([stat(filePath), readFile(filePath, 'utf8')]);
  const summary = extractTrashSummary(content, parsed.slug);
  return {
    id: trashId,
    slug: parsed.slug,
    timestamp: parsed.timestamp,
    deletedAt: timestampToIso(parsed.timestamp),
    title: summary.title,
    category: summary.category,
    size: info.size,
    filePath,
    content,
  };
}

/** 从回收站恢复文章。如果已被重新使用，后台必须先处理新文章。 */
export async function restoreFromTrash(
  trashId: string,
  options: { allowReplace?: boolean } = {},
): Promise<{ slug: string; trashId: string; filePath: string }> {
  const dir = trashDir();
  const trashPath = assertSafeEntryId(trashId, dir);
  const parsed = parseTrashFileName(trashId);
  if (!parsed) throw new Error('非法的回收站文件名');
  if (!(await fileExists(trashPath))) {
    throw new Error('回收站里找不到这条记录');
  }

  const targetPath = path.join(postsDir(), `${parsed.slug}.md`);
  if (await fileExists(targetPath)) {
    if (options.allowReplace === false) throw new Error('当前已有同名文章，请先在后台处理，避免覆盖新版本。');
    await createSnapshot(parsed.slug, 'before-restore');
  }

  await moveFile(trashPath, targetPath);
  resetPostCache();
  return { slug: parsed.slug, trashId, filePath: targetPath };
}

/** 彻底删除回收站中的单条记录 */
export async function purgeTrash(trashId: string): Promise<{ trashId: string; trashPath: string }> {
  const dir = trashDir();
  const trashPath = assertSafeEntryId(trashId, dir);
  await unlink(trashPath);
  return { trashId, trashPath };
}
