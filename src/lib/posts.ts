/**
 * 页面用到的文章工具函数。
 *
 * 这里只有"怎么读文章、怎么把文章变成链接和文字"这些纯逻辑，
 * 真正读文件的活儿在 content/posts.ts 里。
 */
import { loadPosts, type Post } from './content/posts';

export type { Post };

/** 已发布文章，按时间倒序。 */
export async function getPublishedPosts(): Promise<Post[]> {
  return loadPosts();
}

/** 写作页包含已有草稿的分类，输入新分类仍然可以直接发布。 */
export async function writingCategories(): Promise<string[]> {
  const posts = await loadPosts({ drafts: true });
  return [...new Set(posts.map(post => post.data.category).filter(Boolean))];
}

export const postUrl = (post: Post) => `/posts/${post.id}/`;
export const categoryUrl = (name: string) => `/categories/${encodeURIComponent(name)}/`;
export const tagUrl = (name: string) => `/archive/?tag=${encodeURIComponent(name)}`;

/**
 * 路由参数可能带百分号编码（Astro 一般已经解过一次，这里是兜底）。
 * 遇到非法编码（比如孤零零的 %）decodeURIComponent 会抛错，那就原样返回。
 */
export function decodeParam(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDate(date: Date): string {
  // frontmatter 里只有日期（没有时区），按 UTC 解读，避免在不同时区构建时差一天
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** 中日韩字符逐字计，拉丁字母与数字按词计。 */
export function countWords(text: string): number {
  const cjk = text.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  return cjk + latin;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 400));
}

export function groupByCategory(posts: Post[]): Map<string, Post[]> {
  const map = new Map<string, Post[]>();
  for (const post of posts) {
    const list = map.get(post.data.category);
    if (list) list.push(post);
    else map.set(post.data.category, [post]);
  }
  return map;
}

export function groupByTag(posts: Post[]): Map<string, Post[]> {
  const map = new Map<string, Post[]>();
  for (const post of posts) {
    for (const tag of post.data.tags) {
      const list = map.get(tag);
      if (list) list.push(post);
      else map.set(tag, [post]);
    }
  }
  return map;
}
