/**
 * 书架的 WebGL 渲染。
 *
 * - 相机是固定倾斜角的轴测（正交）相机：不能自由旋转，只能平移着浏览；
 *   视角在"倾斜（3D）"和"正视（2D）"之间平滑过渡，两种视图用的是同一个场景；
 * - 书架墙两端有侧板收口，平移到头就停住；
 * - 线条用 LineSegments2（粗线），线宽以像素计，不随缩放变化；
 * - 每个立方体都有一层"只写深度、不写颜色"的面，用来挡住后面的线；
 * - 任何一步失败都会抛错，由调用方回退到静态 2D。
 */
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { clamp } from './random';
import { fitTitle, hasCJK, spineFontSize, toVertical } from './text';
import type { BookModel, DecorPart, ShelfModel, Vec3 } from './types';

export interface Anchor {
  /** 相对舞台左上角的像素坐标 */
  x: number;
  y: number;
}

export type PanDir = 'left' | 'right' | 'up' | 'down';

export interface Shelf3DOptions {
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  model: ShelfModel;
  /** 是否播放"书滑入书架"的入场动画 */
  intro: boolean;
  /** 是否做性能体检（帧率太低时回退到 2D） */
  perfCheck: boolean;
  /** 悬停的书变了（null 表示没有） */
  onHover(id: string | null): void;
  /** 点击：某本书被选中，或点到了空白处（null） */
  onSelect(id: string | null): void;
  /** 需要显示信息卡的那本书的屏幕位置，位置变化时调用 */
  onAnchor(anchor: Anchor | null): void;
  /** WebGL 上下文丢失，调用方应回退到 2D */
  onContextLost(): void;
  /** 性能太差，调用方应回退到 2D（之后仍可手动切回 3D） */
  onSlow(): void;
}

export interface Shelf3D {
  select(id: string | null): void;
  /** 某本书在舞台上的投影位置（信息卡用） */
  anchorOf(id: string): Anchor | null;
  /** 主题色变了，重新读取 CSS 变量 */
  setTheme(): void;
  /** 切换 3D（倾斜）/ 2D（正视），带过渡动画 */
  setView(view: '3d' | '2d'): void;
  /** 逐格移动：左右沿书架走，上下换层 */
  step(dir: PanDir): void;
  /** 回到内容区中央 */
  center(): void;
  destroy(): void;
}

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const DIST = 800; // 相机离目标的距离（正交相机下只影响裁剪）
const PULL_OUT = 9.5; // 抽出时向前移动多少
const HOVER_OUT = 1.4; // 悬停时探出多少
const TURN = 0.2; // 抽出时略微转向读者
const VIEW_TIME = 0.85; // 3D ↔ 2D 过渡时长（秒）
const STEP_TIME = 0.5; // 逐格移动时长
const RETURN_TURN = 0.22; // 归位第一步：转正
const RETURN_DROP = 0.4; // 归位第二步：下降
const WAVE_TIME = 0.5; // 波浪单本时长
const WAVE_REACH = 40; // 波浪传多远
const EDGE = 4; // 书架墙两端允许露出的余量（书架单位）
const SERIF = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif`;

const smooth = (t: number) => t * t * (3 - 2 * t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** 立方体的 12 条棱 */
function boxEdges(w: number, h: number, d: number): number[] {
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  const c = [-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z];
  const e = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  const out: number[] = [];
  for (let i = 0; i < e.length; i += 2) {
    const a = e[i] * 3;
    const b = e[i + 1] * 3;
    out.push(c[a], c[a + 1], c[a + 2], c[b], c[b + 1], c[b + 2]);
  }
  return out;
}

/** 折线 → 线段对 */
function segments(points: Vec3[], closed = false): number[] {
  const out: number[] = [];
  const n = points.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  return out;
}

/** 闭合轮廓 → 三角扇（只用来挡线，不上色） */
function fanGeometry(points: Vec3[]): BufferGeometry {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of points) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= points.length;
  cy /= points.length;
  cz /= points.length;
  const verts: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    verts.push(cx, cy, cz, a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
  return geo;
}

/** 书脊标题：画到一张小画布上，再贴到书脊那一面。文字画成白色，颜色由材质决定。 */
function makeLabel(book: BookModel, pxPerUnit: number): CanvasTexture | null {
  const long = book.kind === 'flat' ? book.w : book.h;
  const short = book.kind === 'flat' ? book.h : book.w;
  const fs = spineFontSize(short);
  if (fs <= 0 || fs * pxPerUnit < 6.5) return null;
  const cjk = hasCJK(book.title);
  const title = fitTitle(book.title, long - 1.8, fs, cjk);
  if (!title) return null;

  const ss = 3; // 超采样，保证放大后仍然清晰
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(4, Math.ceil(short * pxPerUnit * ss));
  canvas.height = Math.max(4, Math.ceil(long * pxPerUnit * ss));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${fs * pxPerUnit * ss}px ${SERIF}`;

  if (book.kind === 'flat') {
    ctx.fillText(title, cx, cy);
  } else if (cjk) {
    const chars = [...toVertical(title)];
    const step = fs * pxPerUnit * ss * 1.08;
    chars.forEach((ch, i) => ctx.fillText(ch, cx, cy + (i - (chars.length - 1) / 2) * step));
  } else {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 2);
    ctx.fillText(title, 0, 0);
    ctx.restore();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

interface BookNode {
  book: BookModel;
  group: Group;
  edge: LineSegments2;
  label: Mesh;
  labelMat: MeshBasicMaterial;
  baseZ: number;
  hover: number;
  pull: number;
  turn: number;
  /** 归位动画计时；-1 表示没有在归位 */
  returning: number;
  waveAmp: number;
  waveDelay: number;
  intro: number;
  active: boolean;
}

export async function mountShelf3D({
  stage,
  canvas,
  model,
  intro,
  perfCheck,
  onHover,
  onSelect,
  onAnchor,
  onContextLost,
  onSlow,
}: Shelf3DOptions): Promise<Shelf3D> {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, DIST * 3);
  const root = new Group();
  const staticGroup = new Group(); // 隔板、装饰：不动
  const bookGroup = new Group(); // 书：会被抽出、推回
  root.add(staticGroup, bookGroup);
  scene.add(root);

  const wallW = model.width;
  const zc = model.depth / 2;
  const homeX = (model.contentMinX + model.contentMaxX) / 2;
  const homeY = model.minY + model.height / 2;
  const viewH = model.viewHeight;
  const yaw3d = model.tilt.yaw * DEG;
  const pitch3d = model.tilt.pitch * DEG;

  const unitBox = new BoxGeometry(1, 1, 1);
  const occluder = new MeshBasicMaterial({
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const occluderDouble = occluder.clone();
  occluderDouble.side = DoubleSide;

  const line = (width: number) =>
    new LineMaterial({ color: 0x000000, linewidth: width, alphaToCoverage: true });
  const mats = {
    frame: line(1.5),
    shelf: line(1.3),
    book: line(1.15),
    band: line(1),
    decor: line(1.1),
    active: line(1.8),
  };
  const colors = {
    ink: new Color(),
    ink2: new Color(),
    ink3: new Color(),
    accent: new Color(),
    accentInk: new Color(),
  };

  function fatLines(points: number[], material: LineMaterial): LineSegments2 {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(points);
    const l = new LineSegments2(geometry, material);
    l.renderOrder = 1; // 必须排在遮挡面之后画，否则挡不住后面的线
    return l;
  }

  // 圆柱侧面的轮廓线取决于视角：这里记下"方位角变了要重画"的线
  const yawListeners: ((a: number) => void)[] = [];

  /** 一组位置随轮廓方位角变化的线段（圆柱的侧边线、杯把……） */
  function dynamicLines(
    segmentCount: number,
    material: LineMaterial,
    fill: (arr: Float32Array, a: number) => void,
  ): LineSegments2 {
    const buffer = new InstancedInterleavedBuffer(new Float32Array(segmentCount * 6), 6, 1);
    buffer.setUsage(DynamicDrawUsage);
    const geometry = new LineSegmentsGeometry();
    geometry.setAttribute('instanceStart', new InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('instanceEnd', new InterleavedBufferAttribute(buffer, 3, 3));
    geometry.instanceCount = segmentCount;
    const l = new LineSegments2(geometry, material);
    l.frustumCulled = false; // 位置是后填的，包围球不可靠
    l.renderOrder = 1;
    yawListeners.push((a) => {
      fill(buffer.array as Float32Array, a);
      buffer.needsUpdate = true;
    });
    return l;
  }

  // ---------- 书架与装饰（静态） ----------

  for (const b of model.boards) {
    const g = new Group();
    g.position.set(b.x, b.y, b.z);
    g.rotation.z = b.rotZ;
    const occ = new Mesh(unitBox, occluder);
    occ.scale.set(b.w, b.h, b.d);
    const strong = b.role === 'frame' || b.role === 'leg';
    g.add(occ, fatLines(boxEdges(b.w, b.h, b.d), strong ? mats.frame : mats.shelf));
    staticGroup.add(g);
  }

  function addPart(part: DecorPart) {
    if (part.kind === 'box') {
      const g = new Group();
      g.position.set(part.cx, part.cy, part.cz);
      g.rotation.z = part.rotZ;
      const occ = new Mesh(unitBox, occluder);
      occ.scale.set(part.w, part.h, part.d);
      g.add(occ, fatLines(boxEdges(part.w, part.h, part.d), mats.decor));
      staticGroup.add(g);
      return;
    }

    if (part.kind === 'frustum') {
      const occ = new Mesh(
        new CylinderGeometry(part.rTop, part.rBot, part.h, 40, 1, true),
        occluderDouble,
      );
      occ.position.set(part.cx, part.y0 + part.h / 2, part.cz);
      const top = part.y0 + part.h;
      const ring = (r: number, y: number): Vec3[] =>
        Array.from({ length: 48 }, (_, i): Vec3 => [
          part.cx + Math.cos((i / 48) * TAU) * r,
          y,
          part.cz + Math.sin((i / 48) * TAU) * r,
        ]);
      const pts = [...segments(ring(part.rTop, top), true), ...segments(ring(part.rBot, part.y0), true)];
      // 两条侧边线必须落在轮廓上：方位角跟着相机偏转走，
      // 否则线会画进杯身里，上下两圈也会在两端露出小尾巴
      const sides = dynamicLines(2, mats.decor, (arr, a) => {
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        arr.set([
          part.cx - part.rBot * ca, part.y0, part.cz - part.rBot * sa,
          part.cx - part.rTop * ca, top, part.cz - part.rTop * sa,
          part.cx + part.rBot * ca, part.y0, part.cz + part.rBot * sa,
          part.cx + part.rTop * ca, top, part.cz + part.rTop * sa,
        ]);
      });
      staticGroup.add(occ, fatLines(pts, mats.decor), sides);
      return;
    }

    if (part.kind === 'radial') {
      // 贴在圆柱侧面的线（杯把）：转到当前视角的轮廓线方向
      const count = part.lines.reduce(
        (s, l) => s + (l.closed ? l.points.length : l.points.length - 1),
        0,
      );
      if (count === 0) return;
      const lines = dynamicLines(count, mats.decor, (arr, a) => {
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        let o = 0;
        for (const l of part.lines) {
          const n = l.points.length;
          const segs = l.closed ? n : n - 1;
          for (let i = 0; i < segs; i++) {
            const p = l.points[i];
            const q = l.points[(i + 1) % n];
            arr[o++] = part.cx + p[0] * ca;
            arr[o++] = p[1];
            arr[o++] = part.cz + p[0] * sa;
            arr[o++] = part.cx + q[0] * ca;
            arr[o++] = q[1];
            arr[o++] = part.cz + q[0] * sa;
          }
        }
      });
      staticGroup.add(lines);
      return;
    }

    if (part.kind === 'plane') {
      staticGroup.add(
        new Mesh(fanGeometry(part.points), occluderDouble),
        fatLines(segments(part.points, true), mats.decor),
      );
      return;
    }

    const pts: number[] = [];
    for (const l of part.lines) pts.push(...segments(l.points, l.closed));
    staticGroup.add(fatLines(pts, mats.decor));
  }

  for (const c of model.compartments) {
    for (const d of c.decor) for (const part of d.parts) addPart(part);
  }

  // ---------- 书 ----------

  const nodes: BookNode[] = [];
  const nodeById = new Map<string, BookNode>();
  const pickables: Mesh[] = [];
  const playIntro = intro && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const total = model.compartments.reduce((s, c) => s + c.books.length, 0);
  const stagger = Math.min(0.035, 0.5 / Math.max(1, total));

  model.compartments.forEach((c) => {
    for (const b of c.books) {
      const group = new Group();
      group.position.set(b.x, b.y, b.z);
      group.rotation.z = b.rotZ;

      const occ = new Mesh(unitBox, occluder);
      occ.scale.set(b.w, b.h, b.d);
      occ.userData.bookId = b.id;
      pickables.push(occ);

      const edge = fatLines(boxEdges(b.w, b.h, b.d), mats.book);
      group.add(occ, edge);

      if (b.band) {
        const z = b.d / 2 + 0.01;
        const o = b.kind === 'flat' ? Math.min(0.9, b.w * 0.1) : Math.min(0.9, b.h * 0.06);
        const pts =
          b.kind === 'flat'
            ? [
                -b.w / 2 + o, -b.h / 2, z, -b.w / 2 + o, b.h / 2, z,
                b.w / 2 - o, -b.h / 2, z, b.w / 2 - o, b.h / 2, z,
              ]
            : [
                -b.w / 2, -b.h / 2 + o, z, b.w / 2, -b.h / 2 + o, z,
                -b.w / 2, b.h / 2 - o, z, b.w / 2, b.h / 2 - o, z,
              ];
        group.add(fatLines(pts, mats.band));
      }

      const labelMat = new MeshBasicMaterial({ transparent: true, depthWrite: false });
      const label = new Mesh(new PlaneGeometry(b.w, b.h), labelMat);
      label.position.z = b.d / 2 + 0.03;
      label.visible = false;
      group.add(label);
      bookGroup.add(group);

      const node: BookNode = {
        book: b,
        group,
        edge,
        label,
        labelMat,
        baseZ: b.z,
        hover: 0,
        pull: 0,
        turn: 0,
        returning: -1,
        waveAmp: 0,
        waveDelay: 0,
        intro: playIntro ? -nodes.length * stagger : 1,
        active: false,
      };
      nodes.push(node);
      nodeById.set(b.id, node);
    }
  });

  function refreshLabels() {
    for (const n of nodes) {
      n.labelMat.map?.dispose();
      n.labelMat.map = makeLabel(n.book, ppu);
      n.labelMat.needsUpdate = true;
      n.label.visible = !!n.labelMat.map;
    }
  }

  // ---------- 主题 ----------

  function applyTheme() {
    const css = getComputedStyle(document.documentElement);
    const read = (name: string) => css.getPropertyValue(name).trim();
    colors.ink.set(read('--ink'));
    colors.ink2.set(read('--ink-2'));
    colors.ink3.set(read('--ink-3'));
    colors.accent.set(read('--accent'));
    colors.accentInk.set(read('--accent-ink'));
    mats.frame.color.copy(colors.ink);
    mats.shelf.color.copy(colors.ink);
    mats.book.color.copy(colors.ink);
    mats.decor.color.copy(colors.ink);
    mats.band.color.copy(colors.ink3);
    mats.active.color.copy(colors.accent);
    for (const n of nodes) n.labelMat.color.copy(n.active ? colors.accentInk : colors.ink2);
  }

  // ---------- 取景 ----------

  let width = 1;
  let height = 1;
  let ppu = 10; // 每个书架单位多少像素
  let dirty = true;

  function fit() {
    width = Math.max(1, stage.clientWidth);
    height = Math.max(1, stage.clientHeight);
    renderer.setSize(width, height, false);
    const halfH = viewH / 2;
    const halfW = halfH * (width / height);
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    const next = height / viewH;
    // 线宽随书架大小缩放：小屏幕上细一点
    const lw = clamp(next / 16, 0.62, 1);
    mats.frame.linewidth = 1.5 * lw;
    mats.shelf.linewidth = 1.3 * lw;
    mats.book.linewidth = 1.15 * lw;
    mats.band.linewidth = 1 * lw;
    mats.decor.linewidth = 1.1 * lw;
    mats.active.linewidth = 1.8 * lw;
    if (Math.abs(next / ppu - 1) > 0.2) {
      ppu = next;
      refreshLabels();
    }
    dirty = true;
  }

  // ---------- 相机状态 ----------

  let tx = homeX; // 相机对准的点（书架正面所在的平面）
  let ty = homeY;
  let vx = 0; // 平移速度（书架单位/秒），松手后带惯性
  let vy = 0;
  let anim: { x0: number; y0: number; x1: number; y1: number; t: number } | null = null;
  let tiltK = 1; // 1 = 3D 倾斜视角，0 = 2D 正视
  let tiltGoal = 1;
  let lastYaw = NaN;

  function placeCamera() {
    const e = smooth(tiltK);
    const yaw = yaw3d * e;
    const pitch = pitch3d * e;
    if (yaw !== lastYaw) {
      // 视角转了：圆柱的轮廓线、杯把跟着挪到新的轮廓方向
      lastYaw = yaw;
      for (const fn of yawListeners) fn(-yaw);
    }
    camera.position.set(
      tx + DIST * Math.sin(yaw) * Math.cos(pitch),
      ty + DIST * Math.sin(pitch),
      zc + DIST * Math.cos(yaw) * Math.cos(pitch),
    );
    camera.lookAt(tx, ty, zc);
    camera.updateMatrixWorld();
  }

  /** 相机能对准的 x 范围：墙比视口宽时停在两端，否则居中 */
  function xRange(): [number, number] {
    const yaw = yaw3d * smooth(tiltK);
    const visibleW = (viewH * (width / height)) / Math.max(0.3, Math.cos(yaw));
    const lo = model.minX - EDGE;
    const hi = model.minX + wallW + EDGE;
    return hi - lo > visibleW ? [lo + visibleW / 2, hi - visibleW / 2] : [(lo + hi) / 2, (lo + hi) / 2];
  }

  function constrain() {
    const visible = viewH / Math.cos(pitch3d * smooth(tiltK));
    const lo = model.minY + visible / 2 - 3;
    const hi = model.minY + model.height - visible / 2 + 3;
    ty = lo < hi ? clamp(ty, lo, hi) : (lo + hi) / 2;
    const [x0, x1] = xRange();
    tx = clamp(tx, x0, x1);
  }

  /** 屏幕上的拖动 → 书架平面上对应的位移，让书架跟手 */
  function panByScreen(dxPx: number, dyPx: number) {
    const e = smooth(tiltK);
    const yaw = yaw3d * e;
    const pitch = pitch3d * e;
    const sx = dxPx / ppu;
    const sy = -dyPx / ppu;
    const dTx = -sx / Math.cos(yaw);
    const dTy = (-sy + dTx * Math.sin(yaw) * Math.sin(pitch)) / Math.cos(pitch);
    tx += dTx;
    ty += dTy;
    return { x: dTx, y: dTy };
  }

  function animateTo(x: number, y: number) {
    anim = { x0: tx, y0: ty, x1: x, y1: y, t: 0 };
    vx = 0;
    vy = 0;
  }

  function step(dir: PanDir) {
    const rows = model.rows;
    const centers = rows.map((r) => r.y + r.h / 2);
    let ri = 0;
    for (let i = 1; i < centers.length; i++) {
      if (Math.abs(centers[i] - ty) < Math.abs(centers[ri] - ty)) ri = i;
    }

    if (dir === 'up' || dir === 'down') {
      // rows[0] 是最上面一层
      const next = clamp(ri + (dir === 'up' ? -1 : 1), 0, rows.length - 1);
      animateTo(tx, centers[next]);
      return;
    }

    const cells = rows[ri].cells;
    let i = cells.findIndex((c) => tx >= c.x && tx < c.x + c.w);
    if (i < 0) i = tx < cells[0].x ? 0 : cells.length - 1;
    // 到头就停住，不再绕回另一头
    const next = dir === 'right' ? Math.min(i + 1, cells.length - 1) : Math.max(i - 1, 0);
    const [x0, x1] = xRange();
    animateTo(clamp(cells[next].x + cells[next].w / 2, x0, x1), ty);
  }

  // ---------- 交互 ----------

  let hovered: string | null = null;
  let selected: string | null = null;
  let pickDirty = false;
  let waveT = -1; // 波浪计时；-1 表示没有波浪在跑
  let down: {
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    lastT: number;
    moved: boolean;
  } | null = null;

  const ndc = new Vector2();
  const raycaster = new Raycaster();
  const tmp = new Vector3();

  function trackPointer(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  function pick(): string | null {
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    return hits.length > 0 ? (hits[0].object.userData.bookId as string) : null;
  }

  function setHover(id: string | null) {
    if (id === hovered) return;
    hovered = id;
    if (!down) canvas.style.cursor = id ? 'pointer' : '';
    onHover(id);
    dirty = true;
  }

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    trackPointer(e);
    down = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: performance.now(),
      moved: false,
    };
    vx = 0;
    vy = 0;
    anim = null;
    canvas.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (down && e.pointerId === down.id) {
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
        down.moved = true;
        canvas.style.cursor = 'grabbing';
        setHover(null);
      }
      if (down.moved) {
        const now = performance.now();
        const dtp = Math.max(0.008, (now - down.lastT) / 1000);
        const d = panByScreen(e.clientX - down.lastX, e.clientY - down.lastY);
        vx = vx * 0.4 + (d.x / dtp) * 0.6;
        vy = vy * 0.4 + (d.y / dtp) * 0.6;
        down.lastT = now;
        dirty = true;
      }
      down.lastX = e.clientX;
      down.lastY = e.clientY;
    } else {
      trackPointer(e);
      pickDirty = true;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!down || e.pointerId !== down.id) return;
    const isClick = !down.moved;
    const idle = performance.now() - down.lastT > 90;
    down = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    canvas.style.cursor = hovered ? 'pointer' : '';
    if (isClick) {
      trackPointer(e);
      onSelect(pick());
    } else if (idle) {
      vx = 0;
      vy = 0;
    }
  };

  const onPointerCancel = () => {
    down = null;
    canvas.style.cursor = hovered ? 'pointer' : '';
  };

  const onPointerLeave = () => {
    if (!down) setHover(null);
  };

  const onLost = (e: Event) => {
    e.preventDefault();
    onContextLost();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('webglcontextlost', onLost);

  // ---------- 屏幕坐标 ----------

  function toScreen(v: Vector3): Anchor {
    v.project(camera);
    return { x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height };
  }

  function anchorOf(id: string): Anchor | null {
    const n = nodeById.get(id);
    if (!n) return null;
    n.group.updateWorldMatrix(true, false);
    tmp.set(n.book.w / 2, 0, n.book.d / 2).applyMatrix4(n.group.matrixWorld);
    return toScreen(tmp);
  }

  let lastAnchorKey = '';
  function emitAnchor() {
    const id = selected ?? hovered;
    const a = id ? anchorOf(id) : null;
    const key = a ? `${Math.round(a.x)},${Math.round(a.y)}` : '';
    if (key !== lastAnchorKey) {
      lastAnchorKey = key;
      onAnchor(a);
    }
  }

  // 分类标签：跟着格子走
  const labelEls = [...stage.querySelectorAll<HTMLElement>('.shelf__label')];
  // 场景用 transform 定位，所以先把原来的 left / top 记下来，回退到 2D 线稿时还原
  const labelHome = labelEls.map((el) => ({ left: el.style.left, top: el.style.top }));
  const cellById = new Map(model.compartments.map((c) => [c.id, c]));
  for (const el of labelEls) {
    el.style.left = '0';
    el.style.top = '0';
  }
  function updateLabels() {
    for (const el of labelEls) {
      const c = cellById.get(el.dataset.cell ?? '');
      if (!c) continue;
      tmp.set(c.x + 1.4, c.y + c.h - 1.1, model.depth);
      const p = toScreen(tmp);
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    }
  }

  // ---------- 渲染循环 ----------

  let raf = 0;
  let destroyed = false;
  let last = performance.now();
  let perfChecked = !perfCheck;
  let perfFrames = 0;
  let perfTime = 0;

  function frame(now: number) {
    if (destroyed) return;
    raf = requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;

    let active = false;

    // 3D ↔ 2D：相机在倾斜和正视之间过渡
    if (tiltK !== tiltGoal) {
      const d = dt / VIEW_TIME;
      tiltK = tiltGoal > tiltK ? Math.min(tiltGoal, tiltK + d) : Math.max(tiltGoal, tiltK - d);
      active = true;
    }

    // 平移：逐格动画 > 拖动 > 松手后的惯性
    if (anim) {
      anim.t += dt;
      const u = clamp(anim.t / STEP_TIME, 0, 1);
      const e = smooth(u);
      tx = anim.x0 + (anim.x1 - anim.x0) * e;
      ty = anim.y0 + (anim.y1 - anim.y0) * e;
      active = true;
      if (u >= 1) anim = null;
    } else if (!down && (Math.abs(vx) > 1 || Math.abs(vy) > 1)) {
      const speed = Math.hypot(vx, vy);
      if (speed > 500) {
        vx *= 500 / speed;
        vy *= 500 / speed;
      }
      tx += vx * dt;
      ty += vy * dt;
      const k = Math.exp(-dt * 4);
      vx *= k;
      vy *= k;
      active = true;
    }
    constrain();
    placeCamera();

    // 书：悬停探出、选中抽出、波浪、归位（先转正再下降）
    const kh = 1 - Math.exp(-dt * 14);
    const kp = 1 - Math.exp(-dt * 9);
    if (waveT >= 0) {
      waveT += dt;
      if (waveT > WAVE_REACH / 90 + WAVE_TIME) waveT = -1;
      active = true;
    }
    for (const n of nodes) {
      const hoverTarget = n.book.id === hovered ? 1 : 0;
      if (Math.abs(hoverTarget - n.hover) > 1e-3) {
        n.hover += (hoverTarget - n.hover) * kh;
        active = true;
      } else n.hover = hoverTarget;

      if (n.returning >= 0) {
        n.returning += dt;
        n.turn = 1 - smooth(clamp(n.returning / RETURN_TURN, 0, 1));
        n.pull = 1 - smooth(clamp((n.returning - RETURN_TURN) / RETURN_DROP, 0, 1));
        active = true;
        if (n.returning >= RETURN_TURN + RETURN_DROP) n.returning = -1;
      } else {
        const pullTarget = n.book.id === selected ? 1 : 0;
        if (Math.abs(pullTarget - n.pull) > 1e-3) {
          n.pull += (pullTarget - n.pull) * kp;
          active = true;
        } else n.pull = pullTarget;
        n.turn = n.pull;
      }

      const wantActive = n.book.id === hovered || n.book.id === selected;
      if (wantActive !== n.active) {
        n.active = wantActive;
        n.edge.material = wantActive ? mats.active : mats.book;
        n.labelMat.color.copy(wantActive ? colors.accentInk : colors.ink2);
      }

      let z = n.baseZ + n.hover * HOVER_OUT + n.pull * PULL_OUT;
      let ry = n.turn * TURN;
      if (waveT >= 0 && n.waveAmp > 0) {
        const u = (waveT - n.waveDelay) / WAVE_TIME;
        if (u > 0 && u < 1) z += n.waveAmp * Math.sin(Math.PI * u);
      }
      if (n.intro < 1) {
        n.intro += dt / 0.7;
        const e = 1 - easeOut(clamp(n.intro, 0, 1));
        z += e * 11;
        ry += e * 0.32;
        active = true;
      }
      n.group.position.z = z;
      n.group.rotation.y = ry;
    }

    if (pickDirty && !down) {
      pickDirty = false;
      setHover(pick());
    }

    // 性能体检：入场动画结束后连续渲染几十帧，帧率太低就回退
    const introDone = nodes.every((n) => n.intro >= 1);
    const measuring = !perfChecked && introDone && !document.hidden;
    if (measuring) {
      perfFrames += 1;
      perfTime += raw;
      if (perfFrames >= 40) {
        perfChecked = true;
        if (perfTime / perfFrames > 0.085) {
          onSlow();
          return;
        }
      }
    }

    if (dirty || active || measuring) {
      renderer.render(scene, camera);
      updateLabels();
      emitAnchor();
      dirty = false;
    }
  }

  // ---------- 启动 ----------

  applyTheme();
  ppu = Math.max(1, stage.clientHeight) / viewH;
  refreshLabels();
  fit();
  constrain();
  placeCamera();

  let resizeTimer = 0;
  const ro = new ResizeObserver(() => {
    fit();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(fit, 220);
  });
  ro.observe(stage);

  raf = requestAnimationFrame(frame);

  return {
    select(id) {
      const prev = selected ? nodeById.get(selected) : undefined;
      selected = id;
      if (prev && prev.book.id !== id) prev.returning = 0;
      const node = id ? nodeById.get(id) : undefined;
      if (node) {
        // 选中的书抬起时，周围的书跟着起一阵波浪
        waveT = 0;
        for (const n of nodes) {
          const d = Math.abs(n.book.x - node.book.x);
          n.waveAmp = d < WAVE_REACH ? 2.4 * (1 - d / WAVE_REACH) : 0;
          n.waveDelay = d / 90;
        }
      }
      dirty = true;
    },
    anchorOf,
    setTheme() {
      applyTheme();
      dirty = true;
    },
    setView(view) {
      tiltGoal = view === '3d' ? 1 : 0;
      dirty = true;
    },
    step,
    center() {
      animateTo(homeX, homeY);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(resizeTimer);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.style.cursor = '';
      labelEls.forEach((el, i) => {
        el.style.left = labelHome[i].left;
        el.style.top = labelHome[i].top;
        el.style.transform = '';
      });
      scene.traverse((obj) => {
        const mesh = obj as Mesh;
        mesh.geometry?.dispose();
      });
      for (const n of nodes) {
        n.labelMat.map?.dispose();
        n.labelMat.dispose();
      }
      for (const m of Object.values(mats)) m.dispose();
      occluder.dispose();
      occluderDouble.dispose();
      renderer.dispose();
    },
  };
}
