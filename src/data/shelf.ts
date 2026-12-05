/**
 * 书架的布局与外观 —— 整座书架就由这一个文件决定。
 *
 * 单位是"书架单位"：一层大约 20 高，一本书 2 ~ 4.6 厚。
 * 改完跑 `npm run dev` 就能看到效果；格子会随文章数量自动变宽。
 *
 * 想改什么：
 * - 格子怎么排        → rows / niche / slants / emptyBay
 * - 书长什么样        → book（或在文章 frontmatter 里写 book: {...}）
 * - 摆哪些小物件      → decor.fillers / decor.idle（或给某一格写 decor）
 * - 视角、放大倍数    → tilt / viewHeight
 */
import type { ShelfConfig, ShelfLayout, ShelfStructure } from '../lib/shelf/types';
import layoutJson from './shelf-layout.json';

const layout = layoutJson as ShelfLayout;

/**
 * 书架的默认布局与外观。每一项都有注释，想改默认值就改这里。
 *
 * 书架管理界面（/shelf-admin/）改过的结构会写进 src/data/shelf-layout.json 的 structure 里，
 * 覆盖这里对应的项；书的摆放写在同一文件的 cells / books 里。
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

/** 书架管理界面改过的结构（rows / niche / slants / …），没写的用上面的默认值 */
const structure = (layout.structure ?? {}) as Partial<ShelfStructure>;

export const shelfConfig: ShelfConfig = {
  ...defaults,
  ...structure,
  /** 书架管理界面写下的编排：哪本书放在哪一格、顺序如何、长什么样 */
  layout: layout as ShelfLayout,
};
