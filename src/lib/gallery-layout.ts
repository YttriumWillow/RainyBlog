import type { GalleryItem } from './gallery';

const categoryOf = (item: GalleryItem) => item.category?.trim() || '未分类';

/** 分类按第一幅作品出现的顺序排列。旧画廊没有分类字段也能进入筛选。 */
export function galleryLayout(items: GalleryItem[], requested: string | null) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = categoryOf(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const active = requested && counts.has(requested) ? requested : '';
  const images = active ? items.filter(item => categoryOf(item) === active) : items;
  const groups = [];
  for (let start = 0; start < images.length;) {
    // 每组至多五幅，六幅拆成 4 + 2，避免最后一幅被强制放大到整行。
    const size = images.length - start === 6 ? 4 : 5;
    const group = images.slice(start, start + size);
    const portrait = group.findIndex(item => (item.ratio ?? 1) < .95);
    let shape = 'lead-first';
    if (group.length >= 4 && portrait === 1) shape = 'portrait-second';
    if (group.length === 5 && portrait === 2) shape = 'portrait-third';
    groups.push({ start, group, shape });
    start += group.length;
  }
  return { counts, active, images, groups };
}
