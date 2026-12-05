/**
 * 把"行/格子定义 + 文章列表"变成一份完整的书架模型。
 * 纯函数、无副作用：同一个输入永远得到同一个书架。
 *
 * 书架是一面"墙"：中间是放文章的内容区，两侧各接一串空格子，
 * 整面墙首尾相接（平移到头会回到另一头），所以它可以无限宽。
 * 为了让接缝看不出来，墙的宽度是空格子宽度的偶数倍，
 * 接缝处不放竖隔板，横隔板连成一整块。
 */
import { buildDecor } from './decor';
import { clamp, hashString, mulberry32 } from './random';
import type {
  BoardModel,
  BookModel,
  CellDef,
  CompartmentModel,
  PostInput,
  ShelfConfig,
  ShelfModel,
  ShelfOptions,
} from './types';

const EPS = 1e-6;
const round = (v: number) => Math.round(v * 1000) / 1000;
const PAD = 1.3; // 格子左右留白
const GAP = 0.18; // 书与书之间的缝
export const TOP_GAP = 2.2; // 书顶与格子顶的最小距离（给左上角的分类标签留出位置）
const MIN_CELL = 8; // 空格子最窄也要有这个宽度，避免出现细缝

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CellRect extends Rect {
  id: string;
  open?: ('left' | 'right')[];
  /** 接缝处的那一格：x 越过周期边界，左右两半在模型里是同一格 */
  seam?: boolean;
}

type Span = [number, number];

function subtractSpans(a: number, b: number, cuts: Span[]): Span[] {
  let spans: Span[] = [[a, b]];
  for (const [c0, c1] of cuts) {
    const next: Span[] = [];
    for (const [s0, s1] of spans) {
      if (c1 <= s0 + EPS || c0 >= s1 - EPS) {
        next.push([s0, s1]);
        continue;
      }
      if (c0 > s0 + EPS) next.push([s0, c0]);
      if (c1 < s1 - EPS) next.push([c1, s1]);
    }
    spans = next;
  }
  return spans.filter(([s0, s1]) => s1 - s0 > EPS);
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((p, q) => p[0] - q[0]);
  const out: Span[] = [];
  for (const [s0, s1] of sorted) {
    const last = out[out.length - 1];
    if (last && s0 <= last[1] + EPS) last[1] = Math.max(last[1], s1);
    else out.push([s0, s1]);
  }
  return out;
}

/**
 * 根据格子的矩形推导出横隔板和竖隔板：
 * 凡是格子的上沿、下沿、左沿、右沿，且外侧还有空间，就在那里放一块板。
 */
function deriveBoards(cells: CellRect[], W: number, H: number, t: number): Rect[] {
  const hLevels = new Map<number, Span[]>();
  const vLevels = new Map<number, Span[]>();
  const add = (map: Map<number, Span[]>, key: number, a: number, b: number) => {
    const k = round(key);
    const list = map.get(k);
    if (list) list.push([a, b]);
    else map.set(k, [[a, b]]);
  };

  for (const c of cells) {
    const top = c.y + c.h;
    const bottom = c.y - t;
    const right = c.x + c.w;
    const left = c.x - t;
    // 横隔板是一整块：格子的左右两边各向外多画一块板厚，跨过竖隔板连起来
    const h0 = Math.max(0, c.x - t);
    const h1 = Math.min(W, right + t);
    if (top > EPS && top + t <= H + EPS) add(hLevels, top, h0, h1);
    if (bottom >= -EPS && bottom + t < H - EPS) add(hLevels, bottom, h0, h1);
    if (c.seam) {
      // 接缝格越过周期边界：横板要把绕回开头的那一段也补上；
      // 它两侧的竖隔板由邻格提供，这里不能再画一遍
      if (right > W + EPS) {
        if (top > EPS && top + t <= H + EPS) add(hLevels, top, 0, right - W);
        if (bottom >= -EPS && bottom + t < H - EPS) add(hLevels, bottom, 0, right - W);
      }
      continue;
    }
    // 紧贴两端侧板的竖隔板不画：侧板本身就在那儿
    if (!c.open?.includes('right') && right > EPS && right + t < W - EPS) add(vLevels, right, c.y, c.y + c.h);
    if (!c.open?.includes('left') && left > EPS && left + t < W - EPS) add(vLevels, left, c.y, c.y + c.h);
  }

  const rects: Rect[] = [];
  for (const [y, owners] of hLevels) {
    const blockers = cells
      .filter((c) => c.y < y + t - EPS && c.y + c.h > y + EPS)
      // 通高格两侧的竖隔板也算在挡板范围里：横板要停在隔板的外沿，不能穿进隔板里
      .map((c): Span => [Math.max(0, c.x - t), Math.min(W, c.x + c.w + t)]);
    for (const [a0, b0] of mergeSpans(owners)) {
      for (const [x0, x1] of subtractSpans(a0, b0, blockers)) rects.push({ x: x0, y, w: x1 - x0, h: t });
    }
  }
  for (const [x, owners] of vLevels) {
    const blockers = cells
      .filter((c) => c.x < x + t - EPS && c.x + c.w > x + EPS)
      .map((c): Span => [c.y, c.y + c.h]);
    for (const [a0, b0] of mergeSpans(owners)) {
      for (const [y0, y1] of subtractSpans(a0, b0, blockers)) rects.push({ x, y: y0, w: t, h: y1 - y0 });
    }
  }
  return rects;
}

// ------------------------------------------------------------------
// 书
// ------------------------------------------------------------------

interface Item {
  post: PostInput;
  t: number;
  h: number;
  d: number;
  inset: number;
  band: boolean;
  pose: 'auto' | 'upright' | 'lean' | 'flat';
}

interface Group {
  kind: 'upright' | 'lean' | 'stack';
  items: Item[];
  width: number;
  angle: number;
}

/** 决定每本书的尺寸和形态：直立、斜靠，或者两三本摞起来平放。 */
function planCell(
  posts: PostInput[],
  maxH: number,
  depth: number,
  book: ShelfConfig['book'],
  rng: () => number,
): Group[] {
  const [hMin, hMax] = book.height;
  const items: Item[] = posts.map((post) => {
    const look = post.book ?? {};
    return {
      post,
      t:
        look.thickness ??
        clamp(book.minThickness + post.words / book.wordsPerUnit, book.minThickness, book.maxThickness) *
          (0.92 + 0.16 * rng()),
      h: maxH * (look.height ?? hMin + (hMax - hMin) * rng()),
      d: depth * (0.8 + 0.13 * rng()),
      inset: 0.5 + rng() * 1.1,
      band: look.band ?? rng() < book.bandChance,
      pose: look.pose ?? (look.flat ? 'flat' : look.lean ? 'lean' : 'auto'),
    };
  });

  const groups: Group[] = [];
  let i = 0;
  let prevLean = false;
  while (i < items.length) {
    const remaining = items.length - i;
    const r = rng();
    // 这本书可以单独指定怎么摆；没指定（auto）就按概率随机
    const pose = items[i].pose;
    const groupable = remaining >= 2 && !prevLean && pose === 'auto';
    if (pose === 'flat' || (groupable && r < book.stackChance)) {
      const n = pose === 'flat' ? 1 : Math.min(remaining, 2 + Math.floor(rng() * 2));
      const members = items.slice(i, i + n);
      const maxLen = Math.min(maxH * 0.82, 13);
      for (const m of members) m.h = Math.min(m.h, maxLen);
      members.sort((a, b) => b.h - a.h); // 大的在下
      groups.push({ kind: 'stack', items: members, width: members[0].h, angle: 0 });
      i += n;
      prevLean = false;
    } else if (pose === 'lean' || (groupable && r < book.stackChance + book.leanChance)) {
      const m = items[i];
      const angle = ((6 + rng() * 6) * Math.PI) / 180;
      groups.push({
        kind: 'lean',
        items: [m],
        width: m.t * Math.cos(angle) + m.h * Math.sin(angle),
        angle,
      });
      i += 1;
      prevLean = true;
    } else {
      groups.push({ kind: 'upright', items: [items[i]], width: items[i].t, angle: 0 });
      i += 1;
      prevLean = false;
    }
  }
  return groups;
}

function groupsWidth(groups: Group[]): number {
  return groups.reduce((s, g) => s + g.width, 0) + GAP * Math.max(0, groups.length - 1);
}

/** 放不下时压缩书的厚度（平放的书摞压不了）。 */
function fitGroups(groups: Group[], avail: number): void {
  const total = groupsWidth(groups);
  if (total <= avail) return;
  const scalable = groups.filter((g) => g.kind !== 'stack').reduce((s, g) => s + g.width, 0);
  const fixed = total - scalable;
  const scale = scalable > 0 ? Math.max(0, (avail - fixed) / scalable) : 1;
  for (const g of groups) {
    if (g.kind === 'upright') {
      const m = g.items[0];
      m.t = Math.max(0.62, m.t * scale);
      g.width = m.t;
    } else if (g.kind === 'lean') {
      const m = g.items[0];
      m.t = Math.max(0.62, m.t * scale);
      g.width = m.t * Math.cos(g.angle) + m.h * Math.sin(g.angle);
    }
  }
}

/** 从左到右把书摆进格子。放不下的直接截断（完整列表在分类页里）。 */
function placeBooks(groups: Group[], cell: Rect, depth: number, rng: () => number) {
  const books: BookModel[] = [];
  let cursor = cell.x + PAD;
  const limit = cell.x + cell.w - PAD;

  for (const g of groups) {
    if (cursor + g.width > limit + EPS) break;
    const base = (m: Item) => ({
      id: m.post.id,
      title: m.post.title,
      url: m.post.url,
      category: m.post.category,
      date: m.post.date,
      words: m.post.words,
      tags: m.post.tags,
      description: m.post.description,
      z: depth - m.inset - m.d / 2,
      d: m.d,
      band: m.band,
    });

    if (g.kind === 'upright') {
      const m = g.items[0];
      books.push({
        ...base(m),
        x: cursor + m.t / 2,
        y: cell.y + m.h / 2,
        w: m.t,
        h: m.h,
        rotZ: 0,
        kind: 'upright',
      });
    } else if (g.kind === 'lean') {
      // 以右下角为支点向右倾倒，上沿靠在右边的书上
      const m = g.items[0];
      const th = g.angle;
      const pivotX = cursor + m.t * Math.cos(th);
      books.push({
        ...base(m),
        x: pivotX - (m.t / 2) * Math.cos(th) + (m.h / 2) * Math.sin(th),
        y: cell.y + (m.t / 2) * Math.sin(th) + (m.h / 2) * Math.cos(th),
        w: m.t,
        h: m.h,
        rotZ: -th,
        kind: 'lean',
      });
    } else {
      const gx = cursor + g.width / 2;
      let yy = cell.y;
      for (const m of g.items) {
        books.push({
          ...base(m),
          x: gx + (rng() - 0.5) * 0.9,
          y: yy + m.t / 2,
          w: m.h,
          h: m.t,
          rotZ: 0,
          kind: 'flat',
        });
        yy += m.t;
      }
    }
    cursor += g.width + GAP;
  }

  return { books, cursor };
}

function validate(config: ShelfConfig): void {
  const ids = new Set<string>();
  config.rows.forEach((row, ri) => {
    if (row.cells.length === 0) throw new Error(`书架第 ${ri + 1} 行没有任何格子`);
    for (const c of row.cells) {
      if (ids.has(c.id)) throw new Error(`书架格子 id 重复："${c.id}"`);
      ids.add(c.id);
      if (!c.category && !c.decor) throw new Error(`书架格子 "${c.id}" 既没有 category 也没有 decor`);
      if (c.category && c.decor) throw new Error(`书架格子 "${c.id}" 不能同时有 category 和 decor`);
      if (c.min > c.max) throw new Error(`书架格子 "${c.id}" 的 min 大于 max`);
    }
  });
  for (const s of config.slants ?? []) {
    if (!config.rows[s.row]?.cells.some((c) => c.id === s.after)) {
      throw new Error(`斜隔板引用的格子 "${s.after}" 不在第 ${s.row + 1} 行`);
    }
  }
}

export function buildShelf(posts: PostInput[], config: ShelfConfig, options: ShelfOptions): ShelfModel {
  validate(config);
  const { rows, niche, depth: D, frame: f, board: t, leg } = config;
  const H = rows.reduce((s, r) => s + r.h, 0) + t * (rows.length - 1);
  const emptyW = config.emptyBay.width;
  const marginW = config.emptyBay.count * emptyW; // 内容区左边留出的宽度

  // 书架管理界面写下的编排：哪本书放在哪一格、顺序如何、长什么样
  const layout = config.layout ?? {};
  const allCells = rows.flatMap((r) => r.cells);
  const placed = new Map<string, { cell: string; index: number }>();
  for (const [cellId, ids] of Object.entries(layout.cells ?? {})) {
    ids.forEach((id, index) => {
      if (!placed.has(id)) placed.set(id, { cell: cellId, index });
    });
  }

  // 书 → 格子：编排里指定的优先，其次按分类，没有对应格子的归到 fallback 格子
  const fallback = allCells.find((c) => c.fallback);
  const assigned = new Map<string, PostInput[]>();
  for (const post of posts) {
    const want = placed.get(post.id)?.cell;
    const cell =
      (want ? allCells.find((c) => c.id === want) : undefined) ??
      allCells.find((c) => c.category === post.category) ??
      fallback;
    if (!cell) continue;
    // 编排里写了这本书的外观，就盖掉 frontmatter 里的写法
    const look = layout.books?.[post.id];
    const item = look ? { ...post, book: { ...post.book, ...look } } : post;
    const bucket = assigned.get(cell.id);
    if (bucket) bucket.push(item);
    else assigned.set(cell.id, [item]);
  }

  // 每个格子的自然宽度：书 + 留白 + 一点呼吸空间，夹在 min ~ max 之间
  interface Plan extends CellRect {
    def: CellDef;
    row: number;
    groups: Group[];
    posts: PostInput[];
  }
  const plans: Plan[] = [];
  const rowYs: number[] = [];
  let yTop = H;
  rows.forEach((row, ri) => {
    const y = yTop - row.h;
    rowYs.push(y);
    for (const def of row.cells) {
      const cellPosts = (assigned.get(def.id) ?? []).sort((a, b) => {
        // 编排里排好序的在前（按编排的顺序），其余按日期倒序
        const pa = placed.get(a.id);
        const pb = placed.get(b.id);
        if (pa && pb) return pa.index - pb.index;
        if (pa) return -1;
        if (pb) return 1;
        return b.date.localeCompare(a.date);
      });
      const groups = def.category
        ? planCell(
            cellPosts,
            row.h - TOP_GAP,
            D,
            config.book,
            mulberry32(hashString(`shelf:${def.id}`)),
          )
        : [];
      const booksW = groupsWidth(groups);
      const natural = PAD * 2 + booksW + (booksW > 0 ? clamp(booksW * 0.4, 3, 9) : 0);
      plans.push({
        id: def.id,
        def,
        row: ri,
        x: 0,
        y,
        w: clamp(natural, def.min, def.max),
        h: row.h,
        open: def.open,
        groups,
        posts: cellPosts,
      });
    }
    yTop = y - t;
  });

  // 各行等宽：差额从右往左补给较窄的行
  const gapAfter = (p: Plan) =>
    config.slants?.find((s) => s.row === p.row && s.after === p.id)?.w ?? t;
  const layoutRow = (ri: number) => {
    let x = marginW;
    for (const p of plans) {
      if (p.row !== ri) continue;
      p.x = x;
      x += p.w + gapAfter(p);
    }
  };
  const rowWidth = (ri: number) => {
    const cells = plans.filter((p) => p.row === ri);
    const last = cells[cells.length - 1];
    return last ? last.x + last.w - marginW : 0;
  };
  rows.forEach((_, ri) => layoutRow(ri));
  const L = Math.max(...rows.map((_, ri) => rowWidth(ri)));
  rows.forEach((_, ri) => {
    let deficit = L - rowWidth(ri);
    if (deficit <= EPS) return;
    const cells = plans.filter((p) => p.row === ri).reverse();
    for (const p of cells) {
      if (deficit <= EPS) break;
      const add = Math.min(p.def.max - p.w, deficit);
      p.w += add;
      deficit -= add;
    }
    if (deficit > EPS) cells[0].w += deficit;
    layoutRow(ri);
  });

  // 内容区：左侧留 marginW，右侧是通高格；整面墙的宽度取空格子宽度的偶数倍，
  // 这样柜脚和竖隔板的间距是均匀的，接缝两侧的格子也能正好对上
  const contentMax = marginW + L + t + niche.w;
  const period = Math.ceil((contentMax + marginW) / (2 * emptyW)) * 2 * emptyW;
  const nicheRect: CellRect = { id: niche.id, x: marginW + L + t, y: 0, w: niche.w, h: H };

  // 内容两侧的空格子。每行的竖隔板错开一点，避免看起来像表格。
  // 竖隔板排在一个均匀的网格上（每格 emptyW 宽），所以接缝两侧的格子正好对上；
  // 贴着周期边界的那一格是完整的一格，只是 x 越过了边界，接缝处不放竖隔板。
  const empties: CellRect[] = [];
  rows.forEach((row, ri) => {
    const stagger = (((ri * 0.37) % 1) - 0.5) * 0.56;
    const n = Math.round(period / emptyW);
    const cuts: number[] = [];
    for (let k = 0; k < n; k++) {
      const x = (k + 0.5 + stagger) * emptyW;
      if (x < marginW - t - MIN_CELL || x > contentMax + t + MIN_CELL) cuts.push(x);
    }
    const left = cuts.filter((x) => x < marginW);
    const right = cuts.filter((x) => x > contentMax);

    const span = (from: number, to: number, id: string, seam = false) => {
      if (to - from < 2) return;
      empties.push({ id, x: from, y: rowYs[ri], w: to - from, h: row.h, seam });
    };

    // 左侧：第一条竖隔板之后到内容区
    left.forEach((c, i) => {
      const to = i + 1 < left.length ? left[i + 1] - t / 2 : marginW - t;
      span(c + t / 2, to, `empty:${ri}:l${i}`);
    });
    // 右侧：内容区到最后一条竖隔板
    right.forEach((c, i) => {
      const from = i === 0 ? contentMax + t : right[i - 1] + t / 2;
      span(from, c - t / 2, `empty:${ri}:r${i}`);
    });
    // 接缝格：右半边 + 左半边合成一格
    const seamFrom = (right.at(-1) ?? contentMax + t) + t / 2;
    const seamTo = (left[0] ?? marginW - t) - t / 2 + period;
    span(seamFrom, seamTo, `empty:${ri}:seam`, true);
  });

  // 摆书、摆固定装饰
  const compartments: CompartmentModel[] = [];
  const packed = new Map<string, { cursor: number; limit: number; maxH: number }>();
  for (const p of plans) {
    const rect = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (p.def.decor) {
      const w = Math.min(p.w * 0.7, 16);
      const parts = buildDecor(p.def.decor, {
        x: p.x + (p.w - w) / 2,
        y: p.y,
        w,
        h: p.h * 0.84,
        z: D * 0.5,
        rng: mulberry32(hashString(`shelf:${p.id}`)),
      });
      compartments.push({
        id: p.id,
        category: null,
        label: '',
        url: null,
        ...rect,
        count: 0,
        shown: 0,
        books: [],
        decor: [{ id: `decor:${p.id}`, kind: p.def.decor, parts }],
      });
      continue;
    }

    fitGroups(p.groups, p.w - PAD * 2);
    const { books, cursor } = placeBooks(p.groups, rect, D, mulberry32(hashString(`shelf:${p.id}`)));
    packed.set(p.id, { cursor, limit: p.x + p.w - PAD, maxH: p.h - TOP_GAP });
    compartments.push({
      id: p.id,
      category: p.def.category ?? null,
      label: p.def.category ?? '',
      url: p.def.category ? options.categoryUrl(p.def.category) : null,
      ...rect,
      count: p.posts.length,
      shown: books.length,
      books,
      decor: [],
    });
  }

  compartments.push({
    id: niche.id,
    category: null,
    label: '',
    url: null,
    x: nicheRect.x,
    y: nicheRect.y,
    w: nicheRect.w,
    h: nicheRect.h,
    count: 0,
    shown: 0,
    books: [],
    decor: [
      {
        id: `decor:${niche.id}`,
        kind: niche.decor,
        parts: buildDecor(niche.decor, {
          x: nicheRect.x + nicheRect.w * 0.12,
          y: 0,
          w: nicheRect.w * 0.76,
          h: H * 0.86,
          z: D * 0.5,
          rng: mulberry32(hashString(`shelf:${niche.id}`)),
        }),
      },
    ],
  });

  // 给留白最多的格子放小物件，整座书架上同一种物件不重复。
  // 书靠左，物件靠右，中间留白。
  const { fillers, idle } = config.decor;
  const budget = new Map(fillers.map((f) => [f.kind, f.max]));
  const fillRng = mulberry32(hashString('shelf:fillers'));
  const bySpace = [...packed.entries()].sort(
    (a, b) => b[1].limit - b[1].cursor - (a[1].limit - a[1].cursor),
  );
  for (const [id, p] of bySpace) {
    const cell = compartments.find((c) => c.id === id)!;
    const remain = p.limit - p.cursor;
    const options = fillers.filter((f) => {
      if ((budget.get(f.kind) ?? 0) <= 0 || f.width + 2.5 > remain) return false;
      // 书立只能紧挨着书，放在大空档里会显得孤零零
      return f.kind !== 'bookend' || remain < 9;
    });
    if (options.length === 0) continue;
    const pick = options[Math.floor(fillRng() * options.length)];
    budget.set(pick.kind, (budget.get(pick.kind) ?? 0) - 1);
    const x = pick.kind === 'bookend' ? p.cursor + 0.1 : p.limit - pick.width;
    cell.decor.push({
      id: `decor:${id}`,
      kind: pick.kind,
      parts: buildDecor(pick.kind, { x, y: cell.y, w: pick.width, h: p.maxH, z: D * 0.5, rng: fillRng }),
    });
  }

  // 空格子偶尔放一件小物件，免得空书架太死板。
  // 每格用自己的随机种子，所以增删格子不会把别处的摆件全部洗牌。
  for (const e of empties) {
    const idleRng = mulberry32(hashString(`shelf:idle:${e.id}`));
    if (idle.kinds.length === 0 || idleRng() > idle.chance) continue;
    const kind = idle.kinds[Math.floor(idleRng() * idle.kinds.length)];
    const w = fillers.find((f) => f.kind === kind)?.width ?? 6;
    if (w + 4 > e.w) continue;
    const x = e.x + (e.w - w) * (0.2 + idleRng() * 0.6);
    compartments.push({
      id: e.id,
      category: null,
      label: '',
      url: null,
      x: e.x,
      y: e.y,
      w: e.w,
      h: e.h,
      count: 0,
      shown: 0,
      books: [],
      decor: [
        {
          id: `decor:${e.id}`,
          kind,
          parts: buildDecor(kind, { x, y: e.y, w, h: e.h - TOP_GAP, z: D * 0.5, rng: idleRng }),
        },
      ],
    });
  }

  // 隔板、斜隔板、顶板、底板、柜脚
  const boards: BoardModel[] = [];
  const cells: CellRect[] = [
    ...plans.map((p) => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, open: p.open })),
    nicheRect,
    ...empties,
  ];
  for (const r of deriveBoards(cells, period, H, t)) {
    boards.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, z: D / 2, w: r.w, h: r.h, d: D, rotZ: 0, role: 'shelf' });
  }
  for (const s of config.slants ?? []) {
    const p = plans.find((q) => q.row === s.row && q.id === s.after);
    if (!p) continue;
    const x0 = p.x + p.w + 0.5;
    const x1 = p.x + p.w + s.w - 0.5;
    const len = Math.hypot(x1 - x0, p.h);
    boards.push({
      x: (x0 + x1) / 2,
      y: p.y + p.h / 2,
      z: D / 2,
      w: len - 0.9,
      h: t,
      d: D,
      rotZ: Math.atan2(p.h, x1 - x0),
      role: 'slant',
    });
  }
  // 顶板和底板正好铺满一个周期，左右两份副本首尾相接
  boards.push(
    { x: period / 2, y: H + f / 2, z: D / 2, w: period, h: f, d: D, rotZ: 0, role: 'frame' },
    { x: period / 2, y: -f / 2, z: D / 2, w: period, h: f, d: D, rotZ: 0, role: 'frame' },
  );
  const legEvery = 2 * emptyW;
  for (let x = legEvery / 2; x < period - EPS; x += legEvery) {
    boards.push({ x, y: -f - leg / 2, z: D / 2, w: 1.8, h: leg, d: D * 0.86, rotZ: 0, role: 'leg' });
  }

  return {
    width: period,
    height: H + 2 * f + leg,
    depth: D,
    minX: 0,
    minY: -f - leg,
    contentMinX: marginW,
    contentMaxX: contentMax,
    rows: rowYs.map((y, ri) => ({
      y,
      h: rows[ri].h,
      cells: cells
        .filter((c) => Math.abs(c.y - y) < EPS)
        .map((c) => ({ x: c.x, w: c.w }))
        .sort((a, b) => a.x - b.x),
    })),
    tilt: config.tilt,
    viewHeight: config.viewHeight,
    boards,
    compartments,
    total: posts.length,
  };
}
