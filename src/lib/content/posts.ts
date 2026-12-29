/**
 * 文章的运行时加载器：每次请求都直接读 src/content/posts/*.md。
 *
 * 为什么不用 astro:content：
 * 它的数据是在构建时同步进 data store、再打包进产物的，
 * 所以按需渲染下新写的文章不会出现（除非重新构建）。
 * 这里改成"请求到来时读文件"，于是后台保存完立刻就能在首页看到。
 *
 * 每次读取都核对文件信息。限制并发，避免大量文章冷启动时耗尽文件句柄。
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { parse as parseYaml } from 'yaml';
import { postsDir } from './paths';
import { canRead, isListed } from './publication';
import { applyScheduledEdits, digest } from './working';
import { formatIssues, postFrontmatterKeys, postSchema, type PostData } from './schema';

export { postsDir };

export interface Post {
  sourceHash?: string;
  /** 文件名去掉 .md —— 也就是文章页 URL 里的那一段 */
  id: string;
  /** 绝对路径；渲染和后台写入都要用 */
  filePath: string;
  /** 最后修改时间（毫秒）和字节数：一起构成"这个文件变没变"的判据 */
  mtimeMs: number;
  size: number;
  /** 校验过的 frontmatter */
  data: PostData;
  /** schema 之外的自定义 frontmatter 字段（编辑 / 切换草稿时原样保留） */
  extraFrontmatter?: Record<string, unknown>;
  /** 去掉 frontmatter 之后的正文（Markdown 原文） */
  body: string;
}

/** 一个读不出来的文件：文件名 + 原因。跳过它，站点照常工作 */
export interface PostProblem {
  file: string;
  message: string;
}

interface CacheEntry {
  filePath: string;
  mtimeMs: number;
  size: number;
  /** 解析成功时的文章 */
  post?: Post;
  /** 解析失败时的原因 */
  problem?: string;
}

const cache = new Map<string, CacheEntry & { ctimeMs: number; ino: number }>();

function extractExtraFrontmatter(rawFrontmatter: string): Record<string, unknown> | undefined {
  if (!rawFrontmatter.trim()) return undefined;
  try {
    const parsed: unknown = parseYaml(rawFrontmatter);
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

/** 读一个文件并解析；任何一步出错都变成一条 problem，而不是抛出去 */
async function readPost(filePath: string, id: string, mtimeMs: number, size: number): Promise<CacheEntry> {
  try {
    const raw = await readFile(filePath, 'utf8');
    // parseFrontmatter 把开头的 --- 段解析成对象，剩下的就是正文
    const { frontmatter, rawFrontmatter, content } = parseFrontmatter(raw, { frontmatter: 'remove' });
    const parsed = postSchema.safeParse(frontmatter);
    if (!parsed.success) return { filePath, mtimeMs, size, problem: formatIssues(parsed.error) };
    const extraFrontmatter = extractExtraFrontmatter(rawFrontmatter);
    return {
      filePath,
      mtimeMs,
      size,
      post: { id, filePath, mtimeMs, size, sourceHash: digest(raw), data: parsed.data, extraFrontmatter, body: content },
    };
  } catch (error) {
    return { filePath, mtimeMs, size, problem: (error as Error).message };
  }
}

/**
 * 扫一遍文章目录，返回全部文章（含草稿）和读不出来的文件。
 * 按发布日期倒序；日期相同的按文件名排，保证顺序稳定。
 */
export async function scanPosts(): Promise<{ posts: Post[]; problems: PostProblem[] }> {
  const dir = postsDir();
  const scheduling = await applyScheduledEdits();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    // 目录都不在（比如测试没建目录）：当作"没有文章"，而不是让整个站点 500
    return { posts: [], problems: [{ file: dir, message: '文章目录不存在' }] };
  }

  // 以 _ 开头的文件是模板 / 草稿笔记，不算文章
  const files = names.filter((name) => name.endsWith('.md') && !name.startsWith('_')).sort();
  const posts: Post[] = [];
  const problems: PostProblem[] = scheduling;
  const alive = new Set<string>();

  let cursor = 0;
  const worker = async () => {
    while (cursor < files.length) {
      const name = files[cursor++];
      const id = name.slice(0, -'.md'.length);
      const filePath = path.join(dir, name);
      let info: Awaited<ReturnType<typeof stat>>;
      try {
        info = await stat(filePath);
      } catch {
        continue; // 列出来之后、读之前被删了：当作不存在
      }
      alive.add(filePath);
      const hit = cache.get(filePath);
      const { mtimeMs, ctimeMs, size, ino } = info;
      let entry = hit;
      if (!entry || entry.mtimeMs !== mtimeMs || entry.ctimeMs !== ctimeMs || entry.size !== size || entry.ino !== ino) {
        entry = { ...await readPost(filePath, id, mtimeMs, size), ctimeMs, ino };
        cache.set(filePath, entry);
      }
      if (entry.post) posts.push(entry.post);
      else problems.push({ file: name, message: entry.problem ?? '未知错误' });
    }
  };
  await Promise.all(Array.from({ length: Math.min(24, files.length) }, worker));

  // 清掉已经删掉或目录切换后不在当前目录的文件，免得缓存无限增长
  for (const key of [...cache.keys()]) if (!alive.has(key)) cache.delete(key);

  posts.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf() || a.id.localeCompare(b.id));
  problems.sort((a, b) => a.file.localeCompare(b.file));
  return { posts, problems };
}

/** 文章列表。默认只给已发布的；后台页面传 { drafts: true } 把草稿也算上 */
export async function loadPosts(options: { drafts?: boolean } = {}): Promise<Post[]> {
  const { posts } = await scanPosts();
  const now = Date.now();
  return options.drafts ? posts : posts.filter((post) => isListed(post.data, now));
}

/** 按 id 找一篇文章；找不到（或者它是草稿而你没要草稿）返回 undefined */
export async function getPost(id: string, options: { drafts?: boolean } = {}): Promise<Post | undefined> {
  const { posts } = await scanPosts();
  return posts.find((post) => post.id === id && (options.drafts || canRead(post.data)));
}

/** 测试用：丢掉缓存（换目录、改环境变量之后调用） */
export function resetPostCache(): void {
  cache.clear();
}
