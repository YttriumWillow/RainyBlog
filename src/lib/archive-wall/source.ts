import { loadSiteConfig } from '../../data/site';
import { loadShelfConfig } from '../../data/shelf';
import { wordsFor } from '../content/entries';
import { formatDate, type Post } from '../posts';
import { loadShelfDisplayConfig } from './config';
import type { ShelfSource } from './library';
import { isImageSource } from '../images';

/** 只向浏览器提供公开的书目信息。旧版只读编排仍可用，新设置都写入 shelf-display.json。 */
export async function loadLibrary(posts: Post[]) {
  const [{ rows, layout }, display, site] = await Promise.all([loadShelfConfig(), loadShelfDisplayConfig(), loadSiteConfig()]);
  const byCategory = new Map<string, string[]>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row?.cells)) continue;
    for (const cell of row.cells) {
      if (!cell?.category) continue;
      const order = layout?.order?.[cell.id];
      if (!byCategory.has(cell.category)) byCategory.set(cell.category, []);
      if (Array.isArray(order)) byCategory.get(cell.category)!.push(...order);
    }
  }
  const source: ShelfSource = {
    binding: site.binding,
    categories: [...byCategory.keys()],
    order: Object.fromEntries(byCategory),
    entries: posts.map(post => {
      const { id, data, extraFrontmatter } = post;
      const legacy = layout?.books?.[id];
      const placement = { ...legacy, ...data.book };
      if (data.book?.flat !== undefined || data.book?.lean !== undefined) delete placement.pose;
      const src = typeof extraFrontmatter?.cover === 'string' ? extraFrontmatter.cover.trim() : '';
      return {
        id, title: data.title, category: data.category, date: formatDate(data.date),
        series: data.series, volume: data.volume,
        words: wordsFor(post), placement, hero: data.hero, heroFocus: data.heroFocus,
        featured: extraFrontmatter?.featured === true || data.tags.includes('精选'),
        cover: isImageSource(src) ? { src } : undefined,
      };
    }),
  };
  return { source, ...display };
}
