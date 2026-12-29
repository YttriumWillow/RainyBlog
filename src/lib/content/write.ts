/**
 * 后台写入文章：把表单里的内容变成一个 Markdown 文件。
 *
 * 写文件用「先写临时文件、再 rename 覆盖」的方式：
 * rename 在同一分区里是原子的，读者要么看到旧文件、要么看到新文件，
 * 永远不会读到写了一半的内容 —— 就算此刻有人正在打开这篇文章也一样。
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml, stringify } from 'yaml';
import { formatDate } from '../posts';
import { atomicWrite, checkFileName, fileExists } from './files';
import { createSnapshot, movePostToTrash } from './history';
import { postsDir } from './paths';
import { resetPostCache } from './posts';
import { postFrontmatterKeys, type PostData } from './schema';

export { atomicWrite, checkFileName };

export interface PostDraft {
  /** 校验过的 frontmatter */
  data: PostData;
  /** 正文（Markdown 原文） */
  body: string;
  /** 新建时想要的文件名（不含 .md）；不填就按"日期-标题"生成 */
  fileName?: string;
  /** 可选：需要一并保留的未知 frontmatter 字段 */
  extra?: Record<string, unknown>;
}

/**
 * 从标题里挑出拉丁字母和数字拼成 slug。
 * 中文标题挑不出东西，就退回一个随机的 post-xxxxxxxx ——
 * 文件名不能是中文（URL 里会变成一长串百分号编码），所以这时要靠用户自己改。
 */
export function slugify(title: string): string {
  const latin = title.toLowerCase().match(/[a-z0-9]+/g)?.join('-');
  return latin || `post-${randomBytes(4).toString('hex')}`;
}

export function defaultFileName(title: string, date: Date): string {
  return `${formatDate(date)}-${slugify(title)}`;
}

function normalizeExtraValue(value: unknown): unknown {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    if (
      value.getUTCHours() === 0 &&
      value.getUTCMinutes() === 0 &&
      value.getUTCSeconds() === 0 &&
      value.getUTCMilliseconds() === 0
    ) {
      return formatDate(value);
    }
    return value.toISOString();
  }
  return value;
}

function extractFrontmatterParts(raw: string): {
  yamlText: string;
  bodyWithSeparator: string;
} | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
  if (match) {
    return { yamlText: match[1], bodyWithSeparator: match[2] };
  }
  const emptyMatch = raw.match(/^---\r?\n---([\s\S]*)$/);
  if (emptyMatch) {
    return { yamlText: '', bodyWithSeparator: emptyMatch[1] };
  }
  return null;
}

async function readExistingExtraFrontmatter(filePath: string): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parts = extractFrontmatterParts(raw);
    if (!parts || !parts.yamlText.trim()) return undefined;
    const parsed: unknown = parseYaml(parts.yamlText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const extra: Record<string, unknown> = {};
    let hasAny = false;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!postFrontmatterKeys.has(key) && value !== undefined) {
        extra[key] = value;
        hasAny = true;
      }
    }
    return hasAny ? extra : undefined;
  } catch {
    return undefined;
  }
}

/** frontmatter + 正文 → 整个文件的内容（保留未知 frontmatter 字段，统一换行符） */
export function serializePost(
  data: PostData,
  body: string,
  extra?: Record<string, unknown>,
): string {
  // 字段顺序和现有文章保持一致；没写的字段就不输出（description / draft / book）
  const frontmatter: Record<string, unknown> = {
    title: data.title,
    // 日期写成字符串，和现有文件一样是 YYYY-MM-DD（不写时间、不带时区）
    date: formatDate(data.date),
    category: data.category,
    tags: data.tags,
  };
  if (data.series) frontmatter.series = data.series;
  if (data.volume !== undefined) frontmatter.volume = data.volume;
  if (data.description) frontmatter.description = data.description;
  if (data.hero) {
    frontmatter.hero = data.hero;
    if (data.heroFocus !== undefined && data.heroFocus !== 50) frontmatter.heroFocus = data.heroFocus;
  }
  if (data.draft) frontmatter.draft = true;
  if (data.visibility && data.visibility !== 'public') frontmatter.visibility = data.visibility;
  for (const key of ['createdAt', 'publishedAt', 'updatedAt', 'publishAt'] as const) {
    if (data[key]) frontmatter[key] = data[key].toISOString();
  }
  if (data.book) frontmatter.book = data.book;

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (!postFrontmatterKeys.has(key) && value !== undefined) {
        frontmatter[key] = normalizeExtraValue(value);
      }
    }
  }

  // lineWidth: 0 表示不折行（摘要很长的时候默认会折成好几行）
  const yaml = stringify(frontmatter, { lineWidth: 0 });
  const normalizedBody = body.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
  if (!normalizedBody) {
    return `---\n${yaml}---\n`;
  }
  return `---\n${yaml}---\n\n${normalizedBody}\n`;
}

/**
 * 保存一篇文章。
 * 传了 id 就是改现有的（文件名不变，URL 不变，覆盖前自动快照并保留未知 frontmatter 字段）；
 * 不传就是新建。
 */
export async function savePost(
  draft: PostDraft,
  options: { id?: string; reason?: string } = {},
): Promise<{ id: string; filePath: string }> {
  const dir = postsDir();
  await mkdir(dir, { recursive: true });

  const id = options.id ?? (draft.fileName?.trim() || defaultFileName(draft.data.title, draft.data.date));
  const invalid = checkFileName(id);
  if (invalid) throw new Error(invalid);

  const filePath = path.join(dir, `${id}.md`);
  let extra = draft.extra;
  if (!options.id) {
    // 新建：不能和已有的文章重名
    const existing = new Set(
      (await readdir(dir)).filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -3)),
    );
    if (existing.has(id)) throw new Error(`已经有一篇文件名是 ${id} 的文章了，换一个`);
  } else if (await fileExists(filePath)) {
    const existingExtra = await readExistingExtraFrontmatter(filePath);
    if (existingExtra || draft.extra) {
      extra = { ...(existingExtra ?? {}), ...(draft.extra ?? {}) };
    }
    await createSnapshot(id, options.reason ?? 'save');
  }

  await atomicWrite(filePath, serializePost(draft.data, draft.body, extra));
  resetPostCache();
  return { id, filePath };
}

/**
 * 只切换草稿状态：只改 frontmatter 里的 draft 字段，
 * 完整保留所有已知/未知 frontmatter 字段以及用户原始 Markdown 正文（一字不改）。
 */
export async function togglePostDraft(
  id: string,
): Promise<{ id: string; filePath: string; draft: boolean; title: string }> {
  const invalid = checkFileName(id);
  if (invalid) throw new Error(invalid);

  const filePath = path.join(postsDir(), `${id}.md`);
  const raw = await readFile(filePath, 'utf8');
  const parts = extractFrontmatterParts(raw);
  if (!parts) {
    throw new Error('文章缺少有效的 YAML frontmatter');
  }

  const parsed: unknown = parts.yamlText.trim() ? parseYaml(parts.yamlText) : {};
  const frontmatter: Record<string, unknown> =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>) }
      : {};

  const nextDraft = !Boolean(frontmatter.draft);
  if (nextDraft) {
    frontmatter.draft = true;
    delete frontmatter.publishAt;
  } else {
    delete frontmatter.draft;
  }
  if (frontmatter.date instanceof Date) {
    frontmatter.date = formatDate(frontmatter.date);
  }

  await createSnapshot(id, nextDraft ? 'before-draft' : 'before-publish');

  const yaml = stringify(frontmatter, { lineWidth: 0 });
  const nextContent = `---\n${yaml}---${parts.bodyWithSeparator}`;
  await atomicWrite(filePath, nextContent);
  resetPostCache();

  return {
    id,
    filePath,
    draft: nextDraft,
    title: typeof frontmatter.title === 'string' && frontmatter.title.trim() ? frontmatter.title : id,
  };
}

/** 软删除一篇文章：先快照，再移入 .history/trash/，返回回收站路径 */
export async function deletePost(id: string): Promise<string> {
  const { trashPath } = await movePostToTrash(id);
  return trashPath;
}
