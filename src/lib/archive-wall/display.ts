import { bookSeed, heroCover, ruleFor, type Binding } from './binding';
import type { BookPlacement } from '../shelf/types';

export const BOOK_TILTS = ['left', 'none', 'right', 'flat'] as const;
export type BookTilt = (typeof BOOK_TILTS)[number];

export const BOOK_HEIGHTS = ['short', 'medium', 'tall'] as const;
export type BookHeight = (typeof BOOK_HEIGHTS)[number];

export const BOOK_WIDTHS = ['slim', 'normal', 'thick'] as const;
export type BookWidth = (typeof BOOK_WIDTHS)[number];

// 沿用已有陈列文件的键名。
export const BOOK_TONES = ['xuan', 'zhe', 'yanzhi', 'dai', 'jiang'] as const;
export type BookTone = (typeof BOOK_TONES)[number];

export const DECOR_KINDS = ['mug', 'plant', 'camera', 'headphones', 'lamp', 'speaker'] as const;
export type DecorKind = (typeof DECOR_KINDS)[number];

export const LEGACY_DECOR_MAP = {
  cup: 'mug',
  plant: 'plant',
  seal: 'camera',
  incense: 'lamp',
  brush: 'headphones',
  scroll: 'speaker',
} as const satisfies Record<string, DecorKind>;

export type LegacyDecorKind = keyof typeof LEGACY_DECOR_MAP;

export const ACCEPTED_DECOR_KINDS = [
  ...DECOR_KINDS,
  'cup',
  'seal',
  'incense',
  'brush',
  'scroll',
] as const;

export function normalizeDecorKind(kind: string): DecorKind {
  if ((DECOR_KINDS as readonly string[]).includes(kind)) {
    return kind as DecorKind;
  }
  if (kind in LEGACY_DECOR_MAP) {
    return LEGACY_DECOR_MAP[kind as LegacyDecorKind];
  }
  return 'mug';
}

export const DECOR_POSITIONS = ['left', 'right'] as const;
export type DecorPosition = (typeof DECOR_POSITIONS)[number];

export interface BookCover {
  src: string;
  style?: 'wash' | 'ink';
  fit?: 'cover' | 'contain';
  focus?: number;
}

export const BOOK_DEPTH = 180;

/** 封面画心四周留出纸边和右侧的装订线。 */
export function printArea(height: number) {
  return { width: BOOK_DEPTH - 28, height: height - 20, left: 10, top: 10 };
}

export function fitCover(image: HTMLImageElement, cover: BookCover) {
  image.dataset.coverStyle = cover.style ?? 'original';
  const focus = cover.fit === 'contain' ? 50 : cover.focus ?? 50;
  image.style.objectFit = cover.fit ?? 'cover';
  image.style.objectPosition = `${focus}% ${focus}%`;
}

export type Trim = 'plain' | 'lines' | 'diamond';
export interface ShelfBookConfig {
  trim?: Trim;
  locked?: { tone: BookTone; heightPct: number; widthUnits: number; trim: Trim; cover?: BookCover };
  tilt?: BookTilt;
  height?: BookHeight;
  width?: BookWidth;
  tone?: BookTone;
  cover?: BookCover;
}

export interface ShelfDecorItem {
  id: string;
  bayKey: string;
  kind: DecorKind;
  position: DecorPosition;
}

export interface ShelfDisplayConfig {
  books: Record<string, ShelfBookConfig>;
  decors: ShelfDecorItem[];
  /** 老配置没开启自动摆件时，保留其空白格。 */
  autoDecor?: boolean;
  quietBays?: string[];
  categories?: string[];
  sort?: Record<string, 'date' | 'title' | 'words'>;
  /** 分类 → 文章 id。仅用作排序，空数组表示按日期。 */
  order?: Record<string, string[]>;
}

export const TILT_DEGREES: Record<BookTilt, number> = {
  left: -10,
  none: 0,
  right: 10,
  flat: -90,
};

export const HEIGHT_PRESET_PCT: Record<BookHeight, number> = {
  short: 72,
  medium: 81,
  tall: 90,
};

export const WIDTH_PRESET_UNITS: Record<BookWidth, number> = {
  slim: 44,
  normal: 56,
  thick: 68,
};

export const TONE_LABELS: Record<BookTone, string> = {
  xuan: '素纸',
  zhe: '亚麻',
  yanzhi: '浅绯',
  dai: '青灰',
  jiang: '朱砂',
};

export const DECOR_META: Record<DecorKind, { label: string; width: number; height: number }> = {
  mug: { label: '马克杯', width: 82, height: 88 },
  plant: { label: '现代盆栽', width: 96, height: 152 },
  camera: { label: '微单相机', width: 104, height: 100 },
  headphones: { label: '头戴耳机', width: 94, height: 158 },
  lamp: { label: '几何台灯', width: 95, height: 172 },
  speaker: { label: '桌面音箱', width: 90, height: 150 },
};

export const DEFAULT_SHELF_DECORS: ShelfDecorItem[] = [
  { id: 'default-mug', bayKey: '技术#2', kind: 'mug', position: 'right' },
  { id: 'default-plant', bayKey: '读书#1', kind: 'plant', position: 'left' },
  { id: 'default-camera', bayKey: '随笔#1', kind: 'camera', position: 'right' },
  { id: 'default-speaker', bayKey: '生活#1', kind: 'speaker', position: 'left' },
];

export function createDefaultShelfDisplayConfig(): ShelfDisplayConfig {
  return {
    books: {},
    decors: DEFAULT_SHELF_DECORS.map((item) => ({ ...item })),
    autoDecor: true,
  };
}

export function makeBayKey(category: string, bayIndexInCategory: number): string {
  return `${category}#${bayIndexInCategory + 1}`;
}

export interface ResolvedBookVisual {
  tilt: BookTilt;
  angleDeg: number;
  heightKind: BookHeight;
  heightPct: number;
  widthKind: BookWidth;
  widthUnits: number;
  tone: BookTone;
  cover?: BookCover;
  band: boolean;
  trim: Trim;
  featured?: boolean;
  stitches: 4 | 6;
  slip: string;
  charUnits: number;
}

/**
 * 解析一本书在书架上的最终视觉参数。
 * 显式配置（含 'none'）优先；未配置项按文章特征与位置生成自然错落默认值。
 */
export function resolveBookVisual(input: {
  id: string;
  title: string;
  words: number;
  indexInBay: number;
  bayIndex: number;
  bayLength: number;
  override?: ShelfBookConfig;
  binding?: Binding;
  category?: string;
  series?: string;
  hero?: string;
  heroFocus?: number;
  featured?: boolean;
  placement?: BookPlacement;
  cover?: BookCover;
}): ResolvedBookVisual {
  const { id, title, words, indexInBay, bayLength, override, placement } = input;
  const series = input.series?.trim();
  const hash = bookSeed(series ? 'series:' + series : id, input.binding);
  const rule = ruleFor(input.binding, input.category ?? '');
  const locked = override?.locked;

  let tilt: BookTilt;
  if (override?.tilt !== undefined) {
    tilt = override.tilt;
  } else if (placement?.flat || placement?.pose === 'flat') {
    tilt = 'flat';
  } else if (placement?.lean || placement?.pose === 'lean') {
    tilt = indexInBay === 0 && bayLength > 1 ? 'right' : 'left';
  } else if (series || placement?.lean === false || placement?.pose === 'upright') {
    tilt = 'none';
  } else if (bayLength >= 3 && indexInBay === bayLength - 2) {
    tilt = 'right';
  } else if (bayLength >= 4 && indexInBay === 0 && hash % 2 === 0) {
    tilt = 'left';
  } else {
    tilt = 'none';
  }

  let heightKind: BookHeight;
  let heightPct: number;
  if (override?.height !== undefined) {
    heightKind = override.height;
    heightPct = HEIGHT_PRESET_PCT[heightKind];
  } else if (typeof placement?.height === 'number' && Number.isFinite(placement.height)) {
    heightPct = Math.max(59, Math.min(92, placement.height * 100));
    heightKind = heightPct < 76 ? 'short' : heightPct < 86 ? 'medium' : 'tall';
  } else if (series) {
    heightKind = 'tall';
    heightPct = 88;
  } else {
    const cycle: BookHeight[] = ['tall', 'medium', 'tall', 'short', 'medium'];
    // Give the default right lean a tall upright support at the end of the stack.
    heightKind = bayLength >= 3 && indexInBay === bayLength - 1 ? 'tall' : cycle[indexInBay % cycle.length];
    const jitter = (hash % 5) - 2;
    heightPct = Math.max(68, Math.min(92, HEIGHT_PRESET_PCT[heightKind] + jitter));
  }

  let widthKind: BookWidth;
  let widthUnits: number;
  if (override?.width !== undefined) {
    widthKind = override.width;
    widthUnits = WIDTH_PRESET_UNITS[widthKind];
  } else if (typeof placement?.thickness === 'number' && Number.isFinite(placement.thickness)) {
    widthUnits = Math.max(42, Math.min(72, placement.thickness * 22));
    widthKind = widthUnits < 50 ? 'slim' : widthUnits < 62 ? 'normal' : 'thick';
  } else {
    widthKind = rule.width ?? (words >= 1800 ? 'thick' : words < 450 ? 'slim' : 'normal');
    const jitter = (hash % 5) - 2;
    widthUnits = words > 5000 && !rule.width ? 72 : WIDTH_PRESET_UNITS[widthKind] + jitter;
  }

  // 同一篇文章换格或改分类后仍保留原来的纸色。
  const papers: BookTone[] = ['xuan', 'xuan', 'zhe', 'xuan', 'dai', 'zhe', 'xuan', 'yanzhi'];
  const tone = locked?.tone ?? override?.tone ?? rule.tone ?? papers[hash % papers.length];
  const trim = locked?.trim ?? override?.trim ?? (placement?.band !== undefined
    ? (placement.band ? 'lines' : 'plain') : rule.trim ?? (series || hash % 3 !== 1 ? 'lines' : 'plain'));
  if (locked) {
    heightPct = locked.heightPct;
    widthUnits = locked.widthUnits;
    heightKind = heightPct < 76 ? 'short' : heightPct < 86 ? 'medium' : 'tall';
    widthKind = widthUnits < 50 ? 'slim' : widthUnits < 62 ? 'normal' : 'thick';
  }

  const chars = [...title];
  const slip = chars.length > 16 ? chars.slice(0, 15).join('') + '…' : title;
  const charUnits = Math.max(
    1,
    [...slip].reduce((sum, c) => sum + (/[a-z0-9. ]/i.test(c) ? 0.58 : 1), 0),
  );

  return {
    tilt,
    angleDeg: TILT_DEGREES[tilt],
    heightKind,
    heightPct,
    widthKind,
    widthUnits,
    tone,
    cover: locked ? locked.cover : override?.cover ?? input.cover ?? heroCover(rule, input.hero, input.heroFocus),
    trim, band: trim !== 'plain', featured: input.featured,
    stitches: 4,
    slip,
    charUnits,
  };
}
