import {
  makeBayKey, resolveBookVisual, type BookCover, type BookTone, type DecorKind, type ShelfDisplayConfig, type ShelfDecorItem,
} from './display';
import {
  BOARD_THICKNESS, TIER_HEIGHT, layoutBayItems, layoutShelfBays, splitBays,
  type BayLayout, type Fitting, type SceneryCell,
} from './path';
import { collateSeries, numberSeries, type SeriesNumber } from '../series';
import type { Binding } from './binding';
import type { BookPlacement } from '../shelf/types';
import { spineType } from './lettering';

export interface ShelfEntry {
  id: string;
  title: string;
  category: string;
  date: string;
  words: number;
  series?: string;
  volume?: number;
  placement?: BookPlacement;
  hero?: string;
  heroFocus?: number;
  featured?: boolean;
  cover?: BookCover;
}

export interface ShelfSource {
  entries: ShelfEntry[];
  binding?: Binding;
  categories: string[];
  order: Record<string, string[]>;
}

/** 只对已存在的项目排序。遗漏的新文章保持原来的时间倒序，过期 id 不占书位。 */
function ranked<T>(items: T[], ids: string[], id: (item: T) => string) {
  const rank = new Map(ids.map((key, i) => [key, i]));
  return [...items].sort((a, b) => (rank.get(id(a)) ?? ids.length) - (rank.get(id(b)) ?? ids.length));
}

const accentObjects: DecorKind[] = ['plant', 'mug', 'headphones', 'camera', 'speaker', 'lamp'];

/** 尽量让短丛书同格摆放。超长系列仍按格容量平分。 */
function splitCollection(entries: ShelfEntry[], numbers: Map<string,SeriesNumber>, limit=5) {
  if (!entries.some(entry=>entry.series)) return splitBays(entries,limit);
  const parts: ShelfEntry[][] = [];
  for (let from=0; from<entries.length;) {
    const left = entries.length-from;
    const count = Math.ceil(left/limit);
    const ideal = Math.ceil(left/count);
    let cut = from + ideal;
    if (count>1) {
      let error = Infinity;
      for (let size=Math.max(1,left-(count-1)*limit); size<=limit; size++) {
        const index=from+size;
        const a=numbers.get(entries[index-1].id);
        const cost=Math.abs(ideal-size) + (a && a.name===entries[index]?.series && a.count<=limit ? limit : 0);
        if (cost<error) { error=cost;cut=index; }
      }
    }
    parts.push(entries.slice(from,cut));
    from=cut;
  }
  return parts;
}

/** 首页、管理页和预览只用这一份陈列。先分类再套用顺序，绝不借移动位置改文章。 */
export function arrangeLibrary(source: ShelfSource, config: ShelfDisplayConfig) {
  const numbers = numberSeries(source.entries);
  const groups = new Map<string, ShelfEntry[]>();
  for (const entry of source.entries) {
    if (!groups.has(entry.category)) groups.set(entry.category, []);
    groups.get(entry.category)!.push(entry);
  }
  const categories = ranked(
    ranked([...groups.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN')), source.categories, s => s),
    config.categories ?? [], s => s,
  );
  const decorations = new Map<string, ShelfDecorItem[]>();
  for (const item of config.decors) {
    if (!decorations.has(item.bayKey)) decorations.set(item.bayKey, []);
    decorations.get(item.bayKey)!.push(item);
  }
  const quiet = new Set(config.quietBays);
  let index = 0;
  const bays = categories.flatMap((category) => {
    const manual = config.order && Object.hasOwn(config.order, category) ? config.order[category] : undefined;
    const ids = manual ?? (Object.hasOwn(source.order, category) ? source.order[category] : []);
    const sort = config.sort?.[category];
    const entries = ranked(groups.get(category)!, sort ? [] : ids, (entry) => entry.id);
    if (sort === 'title') entries.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
    if (sort === 'words') entries.sort((a, b) => b.words - a.words);
    if (sort === 'date') entries.sort((a, b) => b.date.localeCompare(a.date));
    const ordered = sort || manual?.length ? entries : collateSeries(entries,numbers);
    const parts = splitCollection(ordered, numbers, source.binding?.density);
    return parts.map((items, part) => {
      const bayKey = makeBayKey(category, part);
      const bayIndex = index++;
      const volumes = items.map((entry, i) => {
        const visual = resolveBookVisual({
          ...entry, indexInBay: i, bayIndex, bayLength: items.length,
          binding: source.binding, override: Object.hasOwn(config.books, entry.id) ? config.books[entry.id] : undefined,
        });
        return { entry, visual, series: numbers.get(entry.id) };
      });
      const fitted = decorations.get(bayKey) ?? [];
      const decor = source.binding?.decor ?? 'mixed';
      const auto = Boolean(decor !== 'none' && config.autoDecor && !fitted.length && !quiet.has(bayKey));
      const ornaments: ShelfDecorItem[] = auto
        ? [{ id: 'auto', bayKey, position: 'right', kind: decor === 'none' || decor === 'mixed' ? accentObjects[bayIndex % accentObjects.length] : decor }]
        : fitted;
      const layout = layoutBayItems(volumes.map(v => v.visual), ornaments);
      return {
        index: bayIndex, bayKey, category, count: entries.length, part, parts: parts.length,
        volumes, ornaments, auto, layout,
      };
    });
  });
  return { categories, bays };
}

export type ShelfBay = ReturnType<typeof arrangeLibrary>['bays'][number];
export type ShelfItems = ShelfBay['layout'];
export type BookLabel = { id: string; title: string; tone: BookTone; band: boolean; series?: SeriesNumber; diamond?: boolean; featured?: boolean; cover?: BookCover };
export type SceneBay = BayLayout & ShelfItems & {
  category: string;
  labels: BookLabel[];
};
export interface SceneModel {
  bays: SceneBay[];
  scenery: SceneryCell[];
}

export function makeScene(shelf: ShelfBay[]): SceneModel {
  const plan = layoutShelfBays(shelf.map(({ bayKey, layout }) => ({ bayKey, width: layout.width })));
  return {
    scenery: plan.scenery,
    bays: plan.bays.map((bay, i) => ({
      ...bay, ...shelf[i].layout, category: shelf[i].category,
      labels: shelf[i].volumes.map(({ entry, visual, series }) => ({
        series,
        id: entry.id, title: entry.title, tone: visual.tone, band: visual.band, cover: visual.cover,
        diamond: visual.trim === 'diamond' || undefined, featured: visual.featured || undefined,
      })),
    })),
  };
}

// 让前台无 WebGL 时的正视图和管理器的即时预览共用与 3D 场景相同的落点。
export function flatStyle(layout: ShelfItems) {
  return `aspect-ratio: ${layout.width - BOARD_THICKNESS} / ${TIER_HEIGHT - BOARD_THICKNESS}`;
}

export function fittingStyle(item: Fitting, layout: ShelfItems) {
  return `left:${100 * item.x / (layout.width - BOARD_THICKNESS)}%;width:${100 * item.width / (layout.width - BOARD_THICKNESS)}%;height:${100 * item.height / (TIER_HEIGHT - BOARD_THICKNESS)}%`;
}

export function flatSpine(book: ShelfItems['books'][number], layout: ShelfItems, title: string, band: boolean, series?: SeriesNumber) {
  const angle = Math.abs(book.angle) * Math.PI / 180;
  const y = (book.height * Math.cos(angle) + book.widthUnits * Math.sin(angle) - book.height) / 2;
  const x = book.x + (book.width - book.widthUnits) / 2;
  const style = fittingStyle({ ...book, x, width: book.widthUnits }, layout);
  const { columns, run, font } = spineType(title, book.widthUnits, book.height, band, book.tilt === 'flat', !!series);
  const unit = 100 / (layout.width - BOARD_THICKNESS);
  return {
    columns,
    style: `${style};bottom:${100 * y / (TIER_HEIGHT - BOARD_THICKNESS)}%;transform:rotate(${book.angle}deg);--run:${run * unit}cqw;--size:${font * unit}cqw`,
  };
}
