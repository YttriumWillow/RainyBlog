import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ShelfConfig, ShelfLayout, ShelfStructure } from '../lib/shelf/types';

import { shelfLayoutPath } from '../lib/content/paths';
export { shelfLayoutPath };

/**
 * 兼容初版编排和 /api/admin/shelf-layout/。新书架从中沿用分类次序、书目顺序和单本装帧。
 * 新的分格和摆件随实际文章生成，手动修改独立保存在 shelf-display.json。
 */
const defaults: ShelfConfig = {
  /**
   * 书架有几行、每行有哪些格子。从上往下写。
   * 每格：id（唯一即可）、category（放哪个分类的文章）或 decor（固定摆件）、
   * min / max（这一格的宽度范围，实际宽度由文章数量决定）。
   * fallback: true 的那一格收纳所有没有对应格子的分类。
   */
  rows: [
    {
      h: 17,
      cells: [
        { id: 'tech', category: '技术', min: 22, max: 44 },
        { id: 'books', category: '读书', min: 18, max: 36 },
      ],
    },
    {
      h: 21.2,
      cells: [
        { id: 'essay', category: '随笔', min: 18, max: 36 },
        { id: 'life', category: '生活', min: 22, max: 40 },
      ],
    },
    {
      h: 22.2,
      cells: [
        { id: 'other', category: '其他', min: 18, max: 36, fallback: true },
        { id: 'lamp', decor: 'lamp', min: 16, max: 16 },
      ],
    },
  ],

  /** 右侧通高的一格，放一株高盆栽 */
  niche: { id: 'plant', decor: 'plant', w: 22 },

  /** 斜隔板：在第 row 行（从 0 数）、格子 after 之后，留出 w 宽的空档 */
  slants: [{ row: 2, after: 'other', w: 6.8 }],

  /**
   * 内容区两侧的空架子：每格多宽、每侧留几格。
   * 留得越多，书架墙越宽（想更宽就调大 count）。
   */
  emptyBay: { width: 28, count: 5 },

  /** 书的外观 */
  book: {
    /** 最薄 / 最厚 */
    minThickness: 2,
    maxThickness: 4.6,
    /** 每多少字加厚 1 个单位 */
    wordsPerUnit: 1400,
    /** 书高占格子净高的比例范围（0 ~ 1） */
    height: [0.6, 0.96],
    /** 斜靠 / 平放成摞 / 书脊上画两道装饰线 的概率（0 ~ 1） */
    leanChance: 0.12,
    stackChance: 0.15,
    bandChance: 0.4,
  },

  /** 小物件 */
  decor: {
    /**
     * 内容格子里书摆完之后，留白处会摆的小物件：
     * 种类、占多宽、整座书架上最多出现几个。
     */
    fillers: [
      { kind: 'stack', width: 8.5, max: 2 },
      { kind: 'frame', width: 8, max: 1 },
      { kind: 'smallplant', width: 6.5, max: 1 },
      { kind: 'globe', width: 6.4, max: 1 },
      { kind: 'clock', width: 5.6, max: 1 },
      { kind: 'cup', width: 4.6, max: 1 },
      { kind: 'bookend', width: 2.6, max: 3 },
    ],
    /** 两侧空架子上随机摆的小物件：可选种类、每个空格子摆一件的概率 */
    idle: {
      kinds: ['smallplant', 'clock', 'cup', 'globe', 'stack', 'frame'],
      chance: 0.5,
    },
  },

  /** 内空进深 */
  depth: 13,
  /** 外框板厚 */
  frame: 1.1,
  /** 隔板厚 */
  board: 0.8,
  /** 柜脚高 */
  leg: 3.2,

  /** 3D 视角固定倾斜角（度）：左右偏转、俯视 */
  tilt: { yaw: -28, pitch: 17 },
  /** 视口高度（书架单位），决定书放大多少 */
  viewHeight: 38,
};

/** 默认配置本身也导出：测试和"还原"功能要直接拿它 */
export const shelfDefaults = defaults;

let cached: { file: string; mtimeMs: number; size: number; layout: ShelfLayout; problem?: string } | null = null;

/** 优先用外部内容目录里的编排。尚未迁移时继续读项目内的初版文件。 */
export function loadShelfLayout() {
  return readLayout(shelfLayoutPath());
}

async function readLayout(file: string): Promise<{ layout: ShelfLayout; problem?: string }> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(file);
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (missing && !process.env.BLOG_SHELF_LAYOUT?.trim()) {
      const legacy = path.resolve(process.cwd(), 'src/data/shelf-layout.json');
      if (file !== legacy) return readLayout(legacy);
      return { layout: {} };
    }
    cached = null;
    return { layout: {}, problem: '无法读取旧版书架编排' };
  }
  if (cached && cached.file === file && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return { layout: cached.layout, problem: cached.problem };
  }

  let layout: ShelfLayout = {};
  let problem: string | undefined;
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      layout = parsed as ShelfLayout;
    } else {
      problem = '编排文件不是对象';
    }
  } catch (error) {
    problem = `编排文件解析失败：${(error as Error).message}`;
  }
  cached = { file, mtimeMs: info.mtimeMs, size: info.size, layout, problem };
  return { layout, problem };
}

/**
 * 请求时拼出完整配置：默认值 ← 编排文件里的 structure ← 编排文件本身。
 * 页面和书架管理界面都调它，所以两边看到的永远是同一座书架。
 */
export async function loadShelfConfig(): Promise<ShelfConfig> {
  const { layout } = await loadShelfLayout();
  const structure = (layout.structure ?? {}) as Partial<ShelfStructure>;
  return { ...defaults, ...structure, layout };
}

/** 测试用：丢掉缓存 */
export function resetShelfCache(): void {
  cached = null;
}
