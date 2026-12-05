import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

/** 已发布文章，按时间倒序。 */
export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => !data.draft);
  return posts.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export const postUrl = (post: Post) => `/posts/${post.id}/`;
export const categoryUrl = (name: string) => `/categories/${encodeURIComponent(name)}/`;
export const tagUrl = (name: string) => `/tags/${encodeURIComponent(name)}/`;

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
