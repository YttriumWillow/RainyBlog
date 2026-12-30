import { describe, filters } from './catalog';
import type { Post } from '../content/posts';
import type { PostData } from '../content/schema';

export interface DeskLink { title: string; href: string; note: string }
const normalize = (value: string) => value.trim().normalize('NFKC').toLowerCase();
export function matchQuickLinks(links: DeskLink[], input: string) {
  const words = normalize(input).split(/\s+/);
  return links.filter(link => {
    const text = normalize(link.title + ' ' + link.note);
    return words.every(word => text.includes(word));
  });
}

/** 只返回前几条可打开的标题。排序时优先精确书名和文章 ID，再看最近改动。 */
export function quickPosts(
  posts: Post[], working: ReadonlyMap<string, { data: PostData; conflict: boolean }>,
  input: string, now = Date.now(),
) {
  const text = normalize(input).slice(0, 160);
  if (!text) return { items: [], total: 0 };
  const words = text.split(/\s+/);
  const hits = [];
  for (const post of posts) {
    const work = working.get(post.id);
    const row = describe(post, work, now);
    const terms = normalize(row.terms);
    if (!words.every(word => terms.includes(word))) continue;
    const title = work?.data.title || post.data.title;
    const names = [post.id, title, post.data.title].map(normalize);
    const score = names.includes(text) ? 3 : names.some(name => name.startsWith(text)) ? 2
      : names.some(name => name.includes(text)) ? 1 : 0;
    const state = work ? filters.work : filters[row.states[1]];
    const link: DeskLink = {
      title, href: `/admin/posts/${encodeURIComponent(post.id)}/`,
      note: [work?.data.category ?? post.data.category, state].filter(Boolean).join(' · '),
    };
    hits.push({ score, updated: row.updated, link });
  }
  hits.sort((a, b) => b.score - a.score || b.updated - a.updated);
  return { items: hits.slice(0, 8).map(hit => hit.link), total: hits.length };
}
