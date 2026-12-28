/**
 * 文章 → 列表页用的最小形状（PostEntry）。
 *
 * 单独放一个文件是因为 explorer-state.ts 要同时被浏览器用到，
 * 所以它不能 import 任何读文件的模块；这里可以。
 */
import type { PostEntry } from '../explorer-state';
import { countWords, postUrl } from '../posts';
import type { Post } from './posts';

export function toEntry(post: Post): PostEntry {
  return {
    id: post.id,
    title: post.data.title,
    url: postUrl(post),
    date: post.data.date.toISOString().slice(0, 10),
    // getUTCFullYear：日期只有"天"，按 UTC 解读，和 formatDate 保持一致
    year: post.data.date.getUTCFullYear(),
    category: post.data.category,
    tags: post.data.tags,
    description: post.data.description ?? '',
    words: countWords(post.body),
  };
}

export function toEntries(posts: Post[]): PostEntry[] {
  return posts.map(toEntry);
}
