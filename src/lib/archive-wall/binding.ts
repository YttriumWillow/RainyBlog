import { hashString } from '../shelf/random';
import type { BookTone, BookCover, BookWidth, ResolvedBookVisual, ShelfBookConfig, DecorKind } from './display';

export type PaperRule = {
  tone?: BookTone;
  trim?: 'lines' | 'plain' | 'diamond';
  hero?: 'off' | 'original' | 'wash' | 'ink';
  width?: BookWidth;
};
export type Binding = {
  density: number;
  speed: number;
  seed: number;
  decor: 'mixed' | 'none' | DecorKind;
  defaults: PaperRule;
  categories: Record<string, PaperRule>;
};

export const naturalBinding: Binding = {
  density: 5, speed: 1, seed: 0, decor: 'mixed', defaults: {}, categories: {},
};
export const ruleSamples: Record<string, PaperRule> = {
  技术: { tone: 'dai', trim: 'lines' },
  数学: { tone: 'xuan', trim: 'diamond' },
  生活: { tone: 'zhe', trim: 'plain', hero: 'wash' },
  摄影: { tone: 'xuan', trim: 'plain', hero: 'original' },
};
export function ruleFor(binding: Binding | undefined, category: string): PaperRule {
  if (!binding) return {};
  return { ...binding.defaults, ...(Object.hasOwn(binding.categories, category) ? binding.categories[category] : {}) };
}
export function bookSeed(id: string, binding?: Binding) {
  return hashString(binding?.seed ? id + ':' + binding.seed : id);
}
export function heroCover(rule: PaperRule, hero?: string, focus?: number): BookCover | undefined {
  if (!hero || !rule.hero || rule.hero === 'off') return;
  return { src: hero, focus, style: rule.hero === 'original' ? undefined : rule.hero };
}

/** 只冻结装帧。倾斜和支撑需要随旁边的书一起计算。 */
export function pinBinding(visual: ResolvedBookVisual): NonNullable<ShelfBookConfig['locked']> {
  const { heightPct, widthUnits, tone, trim, cover } = visual;
  return { heightPct, widthUnits, tone, trim, cover };
}

/** 批量回归规则时，保留单本的封面、摆放和全部锁定项。 */
export function followRules(books: Record<string, ShelfBookConfig>, ids: string[]) {
  const next = { ...books };
  for (const id of ids) {
    const book = next[id];
    if (!book || book.locked || !Object.hasOwn(next, id)) continue;
    const { tone, width, height, trim, ...custom } = book;
    if (Object.keys(custom).length) next[id] = custom;
    else delete next[id];
  }
  return next;
}
