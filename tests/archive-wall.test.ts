import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultShelfDisplayConfig,
  DECOR_KINDS,
  DECOR_META,
  loadShelfDisplayConfig,
  makeBayKey,
  resetShelfDisplayCache,
  resetShelfDisplayConfig,
  resolveBookVisual,
  saveShelfDisplayConfig,
} from '../src/lib/archive-wall/config';
import {
  BAY_PADDING_X,
  BOARD_THICKNESS,
  BOOK_GAP,
  layoutBayItems,
  cameraAt,
  cameraCenterAt,
  computeBayWidth,
  computeBookClearance,
  layoutShelfBays,
  MIN_BAY_WIDTH,
  MIN_DIVIDER_GAP,
  position,
  splitBays,
  TIER_HEIGHT,
} from '../src/lib/archive-wall/path';
import { motion, placeCamera, spring, restPose } from '../src/lib/archive-wall/scene3d';
import { Drawing } from '../src/lib/archive-wall/geometry';
import { Group, Box3, Mesh, ShaderMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { shelfDisplayPath } from '../src/lib/content/paths';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session';
import { GET, POST } from '../src/pages/api/admin/shelf-display';

const tempDirs: string[] = [];

it('clears the slot before rotating and retraces it on return', () => {
  for (let i = 100; i >= 0; i--) {
    const { turn, pull } = motion(i / 100);
    if (turn > 0) expect(pull).toBe(1);
    if (pull < 1) expect(turn).toBe(0);
  }
  expect(motion(1)).toEqual({ pull: 1, turn: 1 });
  expect(motion(0)).toEqual({ pull: 0, turn: 0 });
});
it('follows a critically damped path at different frame rates', () => {
  for (const fps of [30, 60, 120]) {
    let state = { x: 0, v: 0 };
    for (let i = 0; i < fps; i++) state = spring(state.x, state.v, 5, 1 / fps);
    expect(state.x).toBeCloseTo(5 - 85 * Math.exp(-16), 9);
  }
});
describe('beam contacts and nonintersecting stacks', () => {
  it('packs uprights tightly and preserves both directions of wall and upright support', () => {
    const upright = { tilt: 'none', widthUnits: 56, heightPct: 90 } as const;
    const short = { widthUnits: 44, heightPct: 72 };
    const left = { ...short, tilt: 'left' } as const;
    const right = { ...short, tilt: 'right' } as const;
    const stack = layoutBayItems([right, upright, upright, left]);
    expect(stack.bookends).toHaveLength(0);
    expect(stack.books[0].x + stack.books[0].width).toBeCloseTo(stack.books[1].x);
    expect(stack.books[2].x + stack.books[2].width).toBeCloseTo(stack.books[3].x);
    const opposing = layoutBayItems([right, left]);
    expect(opposing.bookends).toHaveLength(1);
    expect(opposing.books[0].x + opposing.books[0].width).toBeCloseTo(opposing.bookends[0].x);
    expect(opposing.books[1].x).toBeCloseTo(opposing.bookends[0].x + opposing.bookends[0].width);
    expect(stack.books[0].x).toBe(0);
    expect(stack.books[2].x - stack.books[1].x - upright.widthUnits).toBe(BOOK_GAP);
    expect(BOOK_GAP).toBeGreaterThanOrEqual(1);
    expect(BOOK_GAP).toBeLessThanOrEqual(2);
    expect(layoutBayItems([left]).books[0].x).toBe(0);
    const last = layoutBayItems([right]);
    expect(last.books[0].x + last.books[0].width).toBeCloseTo(last.width - BOARD_THICKNESS);
    expect(layoutBayItems([right, { ...upright, heightPct: 65 }]).bookends).toHaveLength(1);
  });

  it.each(['left', 'right'] as const)('uses one end for a whole %s-leaning stack by an ornament', tilt => {
    const books = [59, 92, 76, 80, 61].map((heightPct, i) => ({ tilt, heightPct, widthUnits: i % 2 ? 42 : 72 }));
    const stack = layoutBayItems(books, [{ kind: 'lamp', position: tilt }]);
    expect(stack.bookends).toHaveLength(1);
    const end = stack.bookends[0];
    const last = stack.books.at(-1)!;
    if (tilt === 'left') expect(end.x + end.width).toBeCloseTo(stack.books[0].x);
    else expect(end.x).toBeCloseTo(last.x + last.width);
    expect(layoutBayItems(books).bookends).toHaveLength(0);
  });

  it('cuts through the upright and side of the T-shaped bookend', () => {
    const art = new Drawing(new Group());
    art.bookend(14, 240, 0, 0);
    art.group.updateMatrixWorld();
    const parts = art.group.children.filter(o => o instanceof Mesh);
    const side = (y: number) => new Raycaster(new Vector3(-100, y, -85), new Vector3(1, 0, 0));
    const front = (x: number) => new Raycaster(new Vector3(x, 120, 0), new Vector3(0, 0, -1));
    expect(side(120).intersectObjects(parts, false)).toHaveLength(0);
    expect(side(230).intersectObjects(parts, false).length).toBeGreaterThan(0);
    expect(front(0).intersectObjects(parts, false)).toHaveLength(0);
    expect(front(5).intersectObjects(parts, false).length).toBeGreaterThan(0);
    const bounds = new Box3().setFromObject(art.group, true);
    expect(bounds.min.y).toBeCloseTo(0);
    expect(bounds.max.y).toBeCloseTo(240);
    expect(bounds.min.x).toBeLessThan(-20);
    expect(bounds.max.x).toBeGreaterThan(20);
    art.dispose();
  });

  it('checks actual transformed corners for every tilt sequence of one to five books and all decor kinds', () => {
    const eps = 1e-7;
    const near = (x: number, y: number) => Math.abs(x - y) < eps;
    const high = TIER_HEIGHT - BOARD_THICKNESS;
    const tilts = ['none', 'left', 'right'] as const;
    for (let n = 1; n <= 5; n++) {
      for (let code = 0; code < 3 ** n; code++) {
        const input = Array.from({ length: n }, (_, i) => ({
          tilt: tilts[Math.floor(code / 3 ** i) % 3],
          widthUnits: [42, 56, 70][i % 3],
          heightPct: [92, 68, 81][i % 3],
        }));
        const ornaments = DECOR_KINDS.map((kind, i) => ({
          kind,
          position: i % 2 ? ('left' as const) : ('right' as const),
        }));
        for (const decors of [[], ornaments]) {
          const layout = layoutBayItems(input, decors);
          const width = layout.width - BOARD_THICKNESS;
          expect(layout.decors).toHaveLength(decors.length);
          const items = [...layout.books, ...layout.bookends, ...layout.decors].sort(
            (a, b) => a.x - b.x,
          );
          const isBook = (item: typeof items[number]): item is typeof layout.books[number] => 'tilt' in item;
          // Parallel spines overlap in their axis-aligned bounds. Along the actual
          // surface normal they must touch exactly, with no gap or penetration.
          expect(items.every((item, i) => {
            if (item.bottom || item.height > high || item.x < -eps || item.x + item.width > width + eps) return false;
            const next = items[i + 1];
            if (!next) return true;
            if (isBook(item) && isBook(next) && item.tilt === next.tilt && item.angle !== 0) {
              const a = restPose(item), b = restPose(next);
              const gap = (b.x - a.x) * Math.cos(a.angle) + (b.y - a.y) * Math.sin(a.angle);
              return near(gap, (item.widthUnits + next.widthUnits) / 2);
            }
            return item.x + item.width <= next.x + eps;
          })).toBe(true);

          const supports = [...layout.books.filter((b) => b.tilt === 'none'), ...layout.bookends];
          layout.books.forEach((book, i) => {
            const { tilt, widthUnits: w } = input[i];
            expect(book.tilt).toBe(tilt);
            const pose = restPose(book);
            const corners = [-w / 2, w / 2].flatMap((u) =>
              [-book.height / 2, book.height / 2].map((v) =>
                new Vector3(u, v, 0)
                  .applyAxisAngle(new Vector3(0, 0, 1), pose.angle)
                  .add(new Vector3(pose.x, pose.y, 0)),
              ),
            );
            expect(Math.min(...corners.map((p) => p.y))).toBeCloseTo(0, 9);
            expect(Math.max(...corners.map((p) => p.y))).toBeLessThanOrEqual(high);
            expect(Math.min(...corners.map((p) => p.x))).toBeCloseTo(book.x, 9);
            expect(Math.max(...corners.map((p) => p.x))).toBeCloseTo(book.x + book.width, 9);
            if (tilt === 'none') return;
            const left = tilt === 'left';
            const point = corners[left ? 1 : 3];
            const contact = supports.some(
              (s) => s.height >= point.y - eps && near(point.x, left ? s.x + s.width : s.x),
            );
            const parallel = input[i + (left ? -1 : 1)]?.tilt === tilt;
            expect(parallel || contact || near(point.x, left ? 0 : width)).toBe(true);
          });
        }
      }
    }
  });
});

it.each(DECOR_KINDS)('grounds the %s solid within its reserved footprint', (kind) => {
  const art = new Drawing(new Group());
  art.decor(kind);
  const bounds = new Box3();
  art.group.updateMatrixWorld();
  art.group.traverse((obj) => {
    if (obj instanceof Mesh && !(obj.material instanceof ShaderMaterial)) {
      bounds.expandByObject(obj, true);
    }
  });
  expect(bounds.min.y).toBeCloseTo(0);
  expect(bounds.max.y).toBeLessThanOrEqual(DECOR_META[kind].height + 0.001);
  expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThanOrEqual(DECOR_META[kind].width / 2 + 0.001);
});

it('reserves full-size decor even when the requested bay is too narrow', () => {
  expect(DECOR_KINDS.map((k) => [DECOR_META[k].width, DECOR_META[k].height])).toEqual([
    [82, 88],
    [96, 152],
    [104, 100],
    [94, 158],
    [95, 172],
    [90, 150],
  ]);
  const layout = layoutBayItems(
    [],
    DECOR_KINDS.map((kind) => ({ kind, position: 'right' })),
    620,
  );
  expect(layout.width).toBeGreaterThan(620);
  layout.decors.forEach(({ x, width }, i) => {
    expect(x + width).toBeLessThanOrEqual(layout.decors[i + 1]?.x ?? layout.width - BOARD_THICKNESS);
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  resetShelfDisplayCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps every article exactly once and balances large categories', () => {
  for (let size = 0; size <= 101; size++) {
    const articles = Array.from({ length: size }, (_, i) => i);
    const bays = splitBays(articles);
    expect(bays.flat()).toEqual(articles);
    expect(bays.every((bay) => bay.length > 0 && bay.length <= 5)).toBe(true);
    expect(bays.length).toBe(Math.ceil(size / 5));
  }
  expect(splitBays([1, 2, 3, 4, 5, 6]).map((bay) => bay.length)).toEqual([3, 3]);
});

it('alternates direction at each tier and descends in the same column', () => {
  expect([0, 1, 2, 3, 4, 5].map(position)).toEqual([
    { row: 0, col: 0 },
    { row: 0, col: 1 },
    { row: 1, col: 1 },
    { row: 1, col: 0 },
    { row: 2, col: 0 },
    { row: 2, col: 1 },
  ]);
  expect(cameraAt(0.5)).toEqual({ row: 0, col: 0.5 });
  expect(cameraAt(1.5)).toEqual({ row: 0.5, col: 1 });
  expect(cameraAt(2.5)).toEqual({ row: 1, col: 0.5 });
  for (let step = 64; step >= 1; step--) {
    expect(cameraAt(step)).toEqual(position(step));
    const a = cameraAt(step);
    const b = cameraAt(step - 1);
    expect(Math.abs(a.row - b.row) + Math.abs(a.col - b.col)).toBe(1);
  }
});

describe('自适应书格宽度与错缝排布', () => {
  it.each([
    [1440, 842],
    [390, 786],
    [667, 317],
  ])('projects shelf corners inside %i x %i', (w, h) => {
    const cam = new PerspectiveCamera(31, 1, 10, 50000);
    for (const width of [620, 707, 1050]) {
      placeCamera(cam, w, h, width, 320, 170, 1);
      for (const x of [-width / 2, width / 2])
        for (const y of [-170, 170]) {
          const p = new Vector3(320 + x, y - 170, 0).project(cam);
          expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1);
        }
      expect(new Vector3(320, -170, 0).project(cam).x).toBeCloseTo(0);
    }
  });

  it('随书卷数量、厚薄、倾斜净空与摆件动态增减书格宽度，并保持宽敞格子边距', () => {
    expect(BAY_PADDING_X).toBeGreaterThanOrEqual(64);
    expect(MIN_BAY_WIDTH).toBeGreaterThanOrEqual(600);

    const uprightW = computeBayWidth([{ widthUnits: 56, heightPct: 81, tilt: 'none' }], []);
    const tiltedW = computeBayWidth([{ widthUnits: 56, heightPct: 81, tilt: 'right' }], []);
    const clearNone = computeBookClearance({ widthUnits: 56, heightPct: 81, tilt: 'none' });
    const clearLeft = computeBookClearance({ widthUnits: 56, heightPct: 81, tilt: 'left' });
    expect(clearLeft.left).toBeGreaterThan(clearNone.left);
    expect(tiltedW).toBeGreaterThanOrEqual(uprightW);

    const smallBay = computeBayWidth(
      [
        { widthUnits: 44, heightPct: 72, tilt: 'none' },
        { widthUnits: 56, heightPct: 81, tilt: 'none' },
      ],
      [],
    );
    const largeBay = computeBayWidth(
      [
        { widthUnits: 68, heightPct: 90, tilt: 'left' },
        { widthUnits: 56, heightPct: 81, tilt: 'none' },
        { widthUnits: 56, heightPct: 85, tilt: 'none' },
        { widthUnits: 68, heightPct: 88, tilt: 'right' },
        { widthUnits: 56, heightPct: 78, tilt: 'none' },
      ],
      [{ kind: 'plant', position: 'left' }],
    );
    const bayWithDecor = computeBayWidth(
      [
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
      ],
      [{ kind: 'speaker', position: 'right' }],
    );
    const fiveBookBareBay = computeBayWidth(
      [
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
        { widthUnits: 68, heightPct: 81, tilt: 'none' },
      ],
      [],
    );

    expect(smallBay).toBeGreaterThanOrEqual(MIN_BAY_WIDTH);
    expect(largeBay).toBeGreaterThan(smallBay);
    expect(bayWithDecor).toBeGreaterThan(fiveBookBareBay);
  });

  it('各层采用错缝相位偏移，上下层竖隔板永不对齐，相机精准定焦中心', () => {
    const inputs = [
      {
        bayKey: '技术#1',
        books: Array.from({ length: 5 }, () => ({
          widthUnits: 56,
          heightPct: 82,
          tilt: 'none' as const,
        })),
        decors: [],
      },
      {
        bayKey: '技术#2',
        books: Array.from({ length: 4 }, () => ({
          widthUnits: 56,
          heightPct: 82,
          tilt: 'none' as const,
        })),
        decors: [{ kind: 'mug' as const, position: 'right' as const }],
      },
      {
        bayKey: '读书#1',
        books: Array.from({ length: 3 }, () => ({
          widthUnits: 56,
          heightPct: 80,
          tilt: 'none' as const,
        })),
        decors: [{ kind: 'plant' as const, position: 'left' as const }],
      },
      {
        bayKey: '随笔#1',
        books: Array.from({ length: 2 }, () => ({
          widthUnits: 54,
          heightPct: 78,
          tilt: 'none' as const,
        })),
        decors: [{ kind: 'camera' as const, position: 'right' as const }],
      },
      {
        bayKey: '生活#1',
        books: Array.from({ length: 2 }, () => ({
          widthUnits: 54,
          heightPct: 78,
          tilt: 'none' as const,
        })),
        decors: [{ kind: 'speaker' as const, position: 'left' as const }],
      },
      {
        bayKey: '其他#1',
        books: [{ widthUnits: 56, heightPct: 80, tilt: 'none' as const }],
        decors: [],
      },
    ];

    const { bays, tierOffsets } = layoutShelfBays(inputs);
    expect(bays).toHaveLength(6);
    expect(tierOffsets[0]).not.toBe(tierOffsets[1]);
    expect(tierOffsets[1]).not.toBe(tierOffsets[2]);

    // 校验相邻层之间所有竖隔板 x 坐标均保持安全错缝间距
    const dividersByRow = (row: number) => {
      const rowBays = bays.filter((b) => b.row === row).sort((a, b) => a.x - b.x);
      return [rowBays[0].x, ...rowBays.map((b) => b.x + b.w)];
    };
    for (let r = 1; r < 3; r++) {
      const prev = dividersByRow(r - 1);
      const curr = dividersByRow(r);
      for (const d of curr) {
        for (const p of prev) {
          expect(Math.abs(d - p)).toBeGreaterThanOrEqual(MIN_DIVIDER_GAP);
        }
      }
    }

    // 蛇形相机中心验证
    for (let i = 0; i < bays.length; i++) {
      const cam = cameraCenterAt(i, bays);
      expect(cam.cx).toBeCloseTo(bays[i].cx, 5);
      expect(cam.cy).toBeCloseTo(bays[i].cy, 5);
    }
    const mid = cameraCenterAt(1.5, bays);
    expect(mid.cx).toBeCloseTo((bays[1].cx + bays[2].cx) / 2, 5);
    expect(mid.cy).toBeCloseTo((bays[1].cy + bays[2].cy) / 2, 5);
  });
});

describe('手动倾斜与书卷外观解析', () => {
  it('显式配置 left / none / right 严格生效，未配置项使用自然默认', () => {
    const autoLean = resolveBookVisual({
      id: 'post-a',
      title: '自动斜倚',
      words: 900,
      indexInBay: 1,
      bayIndex: 0,
      bayLength: 3,
    });
    expect(autoLean.tilt).toBe('right');
    expect(autoLean.angleDeg).toBe(10);
    expect(autoLean.stitches).toBe(4);

    const forcedNone = resolveBookVisual({
      id: 'post-a',
      title: '强制竖直',
      words: 900,
      indexInBay: 1,
      bayIndex: 0,
      bayLength: 3,
      override: { tilt: 'none', height: 'tall', width: 'thick', tone: 'dai' },
    });
    expect(forcedNone.tilt).toBe('none');
    expect(forcedNone.angleDeg).toBe(0);
    expect(forcedNone.heightKind).toBe('tall');
    expect(forcedNone.widthKind).toBe('thick');
    expect(forcedNone.tone).toBe('dai');

    const forcedLeft = resolveBookVisual({
      id: 'post-b',
      title: '手动左倾',
      words: 300,
      indexInBay: 0,
      bayIndex: 0,
      bayLength: 1,
      override: { tilt: 'left' },
    });
    expect(forcedLeft.tilt).toBe('left');
    expect(forcedLeft.angleDeg).toBe(-10);
  });
});

describe('shelf-display.json 持久化与管理接口', () => {
  it('未配置时返回 4 件默认摆件，保存与重置正确读写 CONTENT_DIR/shelf-display.json', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'newblog-shelf-'));
    tempDirs.push(dir);
    vi.stubEnv('CONTENT_DIR', dir);
    vi.stubEnv('BLOG_SHELF_DISPLAY', '');
    resetShelfDisplayCache();

    expect(shelfDisplayPath()).toBe(path.join(dir, 'shelf-display.json'));

    expect(DECOR_KINDS).toEqual(['mug', 'plant', 'camera', 'headphones', 'lamp', 'speaker']);

    const initial = await loadShelfDisplayConfig();
    expect(initial.isDefault).toBe(true);
    expect(initial.config.decors).toHaveLength(4);
    expect(initial.config.decors.map((d) => d.kind)).toEqual(['mug', 'plant', 'camera', 'speaker']);

    const saved = await saveShelfDisplayConfig({
      books: {
        'demo-01-hello-shelf': { tilt: 'left', height: 'tall', width: 'thick', tone: 'jiang' },
      },
      decors: [
        { id: 'd1', bayKey: makeBayKey('技术', 0), kind: 'headphones', position: 'left' },
        { id: 'd2', bayKey: makeBayKey('读书', 0), kind: 'lamp', position: 'right' },
      ],
    });
    expect(saved.books['demo-01-hello-shelf']?.tilt).toBe('left');
    expect(saved.decors).toHaveLength(2);

    const reloaded = await loadShelfDisplayConfig();
    expect(reloaded.isDefault).toBe(false);
    expect(reloaded.config).toEqual(saved);

    const disk = JSON.parse(await readFile(path.join(dir, 'shelf-display.json'), 'utf8'));
    expect(disk.decors).toHaveLength(2);

    const reset = await resetShelfDisplayConfig();
    expect(reset).toEqual(createDefaultShelfDisplayConfig());
  });

  it('向后兼容旧版复古摆件名并自动映射为现代 3D 线稿摆件', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'newblog-shelf-legacy-'));
    tempDirs.push(dir);
    vi.stubEnv('CONTENT_DIR', dir);
    vi.stubEnv('BLOG_SHELF_DISPLAY', '');
    resetShelfDisplayCache();

    await writeFile(
      path.join(dir, 'shelf-display.json'),
      JSON.stringify({
        books: {},
        decors: [
          { id: 'l1', bayKey: '技术#1', kind: 'cup', position: 'left' },
          { id: 'l2', bayKey: '技术#2', kind: 'seal', position: 'right' },
          { id: 'l3', bayKey: '读书#1', kind: 'incense', position: 'left' },
          { id: 'l4', bayKey: '随笔#1', kind: 'brush', position: 'right' },
          { id: 'l5', bayKey: '生活#1', kind: 'scroll', position: 'left' },
          { id: 'l6', bayKey: '其他#1', kind: 'plant', position: 'right' },
        ],
      }),
      'utf8',
    );

    const loaded = await loadShelfDisplayConfig();
    expect(loaded.isDefault).toBe(false);
    expect(loaded.config.decors.map((d) => d.kind)).toEqual([
      'mug',
      'camera',
      'lamp',
      'headphones',
      'speaker',
      'plant',
    ]);
  });

  it('未配置 CONTENT_DIR 时支持 BLOG_SHELF_DISPLAY 路径解析并受登录校验保护', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'newblog-shelf-api-'));
    tempDirs.push(dir);
    const customFile = path.join(dir, 'shelf-display.json');
    vi.stubEnv('CONTENT_DIR', '');
    vi.stubEnv('BLOG_SHELF_DISPLAY', customFile);
    // 未设置 CONTENT_DIR 时，历史目录跟随文章目录，不能写入工作区的真实历史。
    vi.stubEnv('BLOG_POSTS_DIR', dir);
    vi.stubEnv('SESSION_SECRET', 's'.repeat(48));
    resetShelfDisplayCache();

    const unauthRes = await GET({
      request: new Request('http://localhost:4321/api/admin/shelf-display/'),
    } as Parameters<typeof GET>[0]);
    expect(unauthRes.status).toBe(401);

    const token = createSessionToken('admin');
    const cookie = `${SESSION_COOKIE}=${token}`;

    const initialRes = await GET({
      request: new Request('http://localhost:4321/api/admin/shelf-display/', { headers: { cookie } }),
    } as Parameters<typeof GET>[0]);
    const { revision } = await initialRes.json() as { revision: string };
    const config = {
      books: { 'demo-02-eigenvalues': { tilt: 'right', tone: 'yanzhi' } },
      decors: [{ id: 'x1', bayKey: '其他#1', kind: 'mug', position: 'left' }],
    };
    const post = (body: unknown) => POST({
      request: new Request('http://localhost:4321/api/admin/shelf-display/', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:4321',
          host: 'localhost:4321',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    } as Parameters<typeof POST>[0]);
    expect((await post(config)).status).toBe(428);
    const postRes = await post({ config, revision });
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as { ok: boolean; config: { decors: unknown[] } };
    expect(postJson.ok).toBe(true);
    expect(postJson.config.decors).toHaveLength(1);
    const snapshots = await readdir(path.join(dir, '.history', 'config-snapshots', 'shelf-display'));
    expect(snapshots).toHaveLength(1);

    const getRes = await GET({
      request: new Request('http://localhost:4321/api/admin/shelf-display/', {
        headers: { cookie },
      }),
    } as Parameters<typeof GET>[0]);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      isDefault: boolean;
      config: { books: Record<string, unknown> };
    };
    expect(getJson.isDefault).toBe(false);
    expect(getJson.config.books['demo-02-eigenvalues']).toEqual({ tilt: 'right', tone: 'yanzhi' });
  });
});
