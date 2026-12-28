/**
 * 书架模型：2D（SVG）与 3D（WebGL）共用同一份数据。
 * 坐标系：x 向右，y 向上，z 朝向读者；单位为"书架单位"。
 * 书架内空的左下角为 (0, 0)，内空背面为 z = 0。
 */

export type Vec3 = [number, number, number];

export interface Polyline {
  points: Vec3[];
  closed?: boolean;
}

export type DecorKind =
  | 'plant'
  | 'lamp'
  | 'frame'
  | 'stack'
  | 'smallplant'
  | 'clock'
  | 'cup'
  | 'globe'
  | 'bookend';

/** 装饰物的零件。每种零件在 2D / 3D 里有各自的画法。 */
export type DecorPart =
  | { kind: 'box'; cx: number; cy: number; cz: number; w: number; h: number; d: number; rotZ: number }
  | { kind: 'frustum'; cx: number; y0: number; cz: number; rTop: number; rBot: number; h: number }
  | { kind: 'plane'; points: Vec3[] }
  | { kind: 'lines'; lines: Polyline[] }
  /**
   * 贴在圆柱侧面的线（如杯把）。点的 x 是到轴的距离，z 恒为 0；
   * 3D 渲染时转到当前视角的轮廓线方向，2D（正视）时就是正右方。
   */
  | { kind: 'radial'; cx: number; cz: number; lines: Polyline[] };

export interface DecorModel {
  id: string;
  kind: string;
  /** 按从后到前的顺序排列，2D 直接按这个顺序画 */
  parts: DecorPart[];
}

/** 一本书在书架上的摆放方式（文章 frontmatter 的 book 字段、书架管理界面都写它） */
export interface BookPlacement {
  /** 书高占格子净高的比例（0 ~ 1） */
  height?: number;
  /** 书脊厚度（书架单位） */
  thickness?: number;
  /** 摆法：auto 交给算法，upright 直立，lean 斜靠，flat 平放 */
  pose?: 'auto' | 'upright' | 'lean' | 'flat';
  /** 书脊上是否画两道装饰线 */
  band?: boolean;
  /** 旧写法：等价于 pose: 'flat' / 'lean' */
  flat?: boolean;
  lean?: boolean;
}

/** 书架管理界面可以改的结构：行与格子、通高格、斜隔板、两侧空架子、小物件 */
export interface ShelfStructure {
  rows: RowDef[];
  niche: ShelfConfig['niche'];
  slants: NonNullable<ShelfConfig['slants']>;
  emptyBay: ShelfConfig['emptyBay'];
  decor: ShelfConfig['decor'];
}

/** 书架管理界面写下的编排（src/data/shelf-layout.json） */
export interface ShelfLayout {
  /** 书架管理界面改过的结构；没写的部分用 src/data/shelf.ts 里的默认值 */
  structure?: Partial<ShelfStructure>;
  /**
   * 格子 id → 这一格里书的顺序（文章 id）。
   *
   * 只决定格内顺序，不决定归属：书放在哪一格只看文章的 category。
   * 这样改分类就自动换格子，书架管理界面只管"这一格里谁排前面"。
   * 没写进来的文章排在已排好的之后，按日期倒序；
   * 指向别的格子、或者已经不存在的 id 会被直接忽略。
   */
  order?: Record<string, string[]>;
  /** 文章 id → 这本书的外观 */
  books?: Record<string, BookPlacement>;
}

export interface PostInput {
  id: string;
  title: string;
  url: string;
  category: string;
  date: string;
  words: number;
  tags: string[];
  description?: string;
  book?: BookPlacement;
}

export interface BookModel {
  id: string;
  title: string;
  url: string;
  category: string;
  date: string;
  words: number;
  tags: string[];
  description?: string;
  /** 中心点 */
  x: number;
  y: number;
  z: number;
  /** w：书脊宽度（平放时是书高）；h：高度（平放时是厚度）；d：进深 */
  w: number;
  h: number;
  d: number;
  /** 绕 z 轴的倾角，逆时针为正 */
  rotZ: number;
  kind: 'upright' | 'lean' | 'flat';
  /** 书脊上是否画两道装饰线 */
  band: boolean;
}

export interface BoardModel {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotZ: number;
  /** 外框 / 隔板 / 斜隔板 / 柜脚 */
  role: 'frame' | 'shelf' | 'slant' | 'leg';
}

export interface CompartmentModel {
  id: string;
  category: string | null;
  label: string;
  url: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 该分类的文章总数 */
  count: number;
  /** 书架上实际摆出来的数量 */
  shown: number;
  books: BookModel[];
  decor: DecorModel[];
}

export interface ShelfModel {
  /** 书架墙一个循环周期的宽度（平移到头会回到另一头） */
  width: number;
  /** 含顶板、底板和柜脚的总高 */
  height: number;
  depth: number;
  minX: number;
  minY: number;
  /** 文章所在的那一段（2D 回退只画这一段；3D 初始视角也对着这里） */
  contentMinX: number;
  contentMaxX: number;
  /** 每一层的格子（方向键逐格浏览时用） */
  rows: { y: number; h: number; cells: { x: number; w: number }[] }[];
  /** 3D 视角的固定倾斜角（度）与视口高度（书架单位） */
  tilt: { yaw: number; pitch: number };
  viewHeight: number;
  boards: BoardModel[];
  compartments: CompartmentModel[];
  total: number;
}

export interface CellDef {
  id: string;
  /** 分类名；与 decor 二选一 */
  category?: string;
  /** 固定摆件；与 category 二选一 */
  decor?: DecorKind;
  /** 没有对应格子的分类都归到这里 */
  fallback?: boolean;
  /** 宽度范围（书架单位）。实际宽度由文章数量决定 */
  min: number;
  max: number;
  /** 这一侧不生成竖隔板（旁边是斜隔板时用） */
  open?: ('left' | 'right')[];
}

export interface RowDef {
  /** 行高 */
  h: number;
  cells: CellDef[];
}

export interface ShelfConfig {
  rows: RowDef[];
  /** 右侧通高的一格 */
  niche: { id: string; decor: DecorKind; w: number };
  /** 斜隔板：在第 row 行、格子 after 之后，留出 w 宽的空档 */
  slants?: { row: number; after: string; w: number }[];
  /** 内容两侧的空格子：每格宽度、一侧留几格（留得越多，书架越宽） */
  emptyBay: { width: number; count: number };
  /** 书的外观 */
  book: {
    /** 最薄 / 最厚（书架单位） */
    minThickness: number;
    maxThickness: number;
    /** 每多少字加厚 1 个单位 */
    wordsPerUnit: number;
    /** 书高占格子净高的比例范围 */
    height: [number, number];
    /** 斜靠、平放成摞、书脊装饰线的概率 */
    leanChance: number;
    stackChance: number;
    bandChance: number;
  };
  /** 装饰物 */
  decor: {
    /** 内容格子留白处的小物件：种类、宽度、整座书架最多出现几个 */
    fillers: { kind: DecorKind; width: number; max: number }[];
    /** 空架子上随机摆的小物件：种类、每个空格子摆一件的概率 */
    idle: { kinds: DecorKind[]; chance: number };
  };
  /** 内空进深 */
  depth: number;
  /** 外框板厚 */
  frame: number;
  /** 隔板厚 */
  board: number;
  /** 柜脚高 */
  leg: number;
  /** 3D 视角固定倾斜角（度）：左右偏转、俯视 */
  tilt: { yaw: number; pitch: number };
  /** 视口高度（书架单位），决定书放大多少 */
  viewHeight: number;
  /** 书架管理界面写下的编排 */
  layout?: ShelfLayout;
}

export interface ShelfOptions {
  /** 分类页地址 */
  categoryUrl: (name: string) => string;
}
