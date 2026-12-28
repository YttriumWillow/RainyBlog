/**
 * 书架上的小物件：盆栽、台灯、画框、书堆、座钟、书立。
 * 每个物件生成一串"零件"，零件是三维折线或简单实体，
 * 2D 渲染器做正投影，3D 渲染器直接画线并做遮挡。
 */
import { clamp } from './random';
import type { DecorKind, DecorPart, Polyline, Vec3 } from './types';

const TAU = Math.PI * 2;

export interface DecorCtx {
  /** 物件占位：左下角 (x, y)，宽 w，可用的最大高度 h，中心进深 z */
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  rng: () => number;
}

export type { DecorKind };

const v3 = (x: number, y: number, z: number): Vec3 => [x, y, z];

/** 一片叶子的轮廓：沿 axis 方向伸展，widthDir 方向展开宽度。 */
function leafOutline(
  base: Vec3,
  axis: Vec3,
  widthDir: Vec3,
  len: number,
  wid: number,
  profile: (s: number) => number,
  n = 8,
): Vec3[] {
  const at = (s: number, side: number): Vec3 => {
    const u = s * len;
    const v = side * wid * 0.5 * profile(s);
    return v3(
      base[0] + u * axis[0] + v * widthDir[0],
      base[1] + u * axis[1] + v * widthDir[1],
      base[2] + u * axis[2] + v * widthDir[2],
    );
  };
  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) pts.push(at(i / n, -1));
  for (let i = n - 1; i >= 1; i--) pts.push(at(i / n, 1));
  return pts;
}

/** 虎尾兰：底部略收，中下部最宽，叶尖收成尖。 */
const swordProfile = (s: number) =>
  s < 0.25
    ? 0.62 + 0.38 * Math.sin((s / 0.25) * (Math.PI / 2))
    : Math.cos(((s - 0.25) / 0.75) * (Math.PI / 2)) ** 0.85;

/** 圆叶：两头收，中间鼓。 */
const roundProfile = (s: number) => Math.sin(Math.PI * clamp(s * 0.96 + 0.02, 0, 1)) ** 0.62;

/** 高盆栽：一只花盆加一丛直立的剑叶。 */
function plant({ x, y, w, h, z, rng }: DecorCtx): DecorPart[] {
  const cx = x + w / 2;
  const potH = Math.min(h * 0.2, 7.2);
  const rTop = Math.min(w * 0.24, 5);
  const rBot = rTop * 0.72;
  const soilY = y + potH - 0.5;
  const n = 6;

  const leaves: { az: number; tilt: number; len: number; wid: number; r: number }[] = [];
  for (let i = 0; i < n; i++) {
    leaves.push({
      az: (i / n) * TAU + rng() * 0.5,
      tilt: 0.03 + rng() * 0.15,
      len: (h - potH) * (0.62 + rng() * 0.34),
      wid: 2.5 + rng() * 1.1,
      r: rTop * 0.42 * rng(),
    });
  }
  leaves.sort((a, b) => Math.sin(a.az) - Math.sin(b.az));

  const parts: DecorPart[] = [];
  for (const leaf of leaves) {
    const ca = Math.cos(leaf.az);
    const sa = Math.sin(leaf.az);
    const st = Math.sin(leaf.tilt);
    const ct = Math.cos(leaf.tilt);
    const base = v3(cx + leaf.r * ca, soilY, z + leaf.r * sa);
    const axis = v3(st * ca, ct, st * sa);
    parts.push({
      kind: 'plane',
      points: leafOutline(base, axis, v3(-sa, 0, ca), leaf.len, leaf.wid, swordProfile),
    });
    // 叶脉：一根从叶柄到叶尖的中线
    const along = (s: number): Vec3 => [
      base[0] + axis[0] * leaf.len * s,
      base[1] + axis[1] * leaf.len * s,
      base[2] + axis[2] * leaf.len * s,
    ];
    parts.push({ kind: 'lines', lines: [{ points: [along(0.05), along(0.9)] }] });
  }

  // 盆沿：一圈略宽的边
  const rimH = 0.9;
  parts.push({ kind: 'frustum', cx, y0: y + potH - rimH, cz: z, rTop: rTop * 1.07, rBot: rTop, h: rimH });
  parts.push({ kind: 'frustum', cx, y0: y, cz: z, rTop, rBot, h: potH - rimH });
  return parts;
}

/** 小盆栽：矮花盆加几片向外散开的圆叶。 */
function smallplant({ x, y, w, h, z, rng }: DecorCtx): DecorPart[] {
  const cx = x + w / 2;
  const potH = Math.min(h * 0.3, 3.4);
  const rTop = Math.min(w * 0.3, 2.3);
  const rBot = rTop * 0.74;
  const soilY = y + potH - 0.3;
  const n = 6;

  const leaves = Array.from({ length: n }, (_, i) => ({
    az: (i / n) * TAU + rng() * 0.7,
    tilt: 0.45 + rng() * 0.55,
    len: Math.min(h - potH, 6.5) * (0.72 + rng() * 0.28),
    wid: 2.2 + rng() * 1.2,
  })).sort((a, b) => Math.sin(a.az) - Math.sin(b.az));

  const parts: DecorPart[] = leaves.map((leaf) => {
    const ca = Math.cos(leaf.az);
    const sa = Math.sin(leaf.az);
    const st = Math.sin(leaf.tilt);
    const ct = Math.cos(leaf.tilt);
    return {
      kind: 'plane',
      points: leafOutline(
        v3(cx + 0.3 * ca, soilY, z + 0.3 * sa),
        v3(st * ca, ct, st * sa),
        v3(-sa, 0, ca),
        leaf.len,
        leaf.wid,
        roundProfile,
      ),
    };
  });

  parts.push({ kind: 'frustum', cx, y0: y, cz: z, rTop, rBot, h: potH });
  return parts;
}

/** 台灯：圆底座、弯臂、灯罩。 */
function lamp({ x, y, w, h, z }: DecorCtx): DecorPart[] {
  const cx = x + w / 2;
  const baseR = Math.min(w * 0.24, 3.4);
  const baseH = 0.7;
  const elbow = v3(cx - w * 0.12, y + h * 0.6, z);
  const head = v3(cx + w * 0.1, y + h * 0.88, z);

  const sa = v3(0.5, -0.866, 0);
  const sp = v3(0.866, 0.5, 0);
  const shadeLen = Math.min(h * 0.2, 4.2);
  const shade: Vec3[] = [
    v3(head[0] - sp[0] * 0.8, head[1] - sp[1] * 0.8, z),
    v3(head[0] + sp[0] * 0.8, head[1] + sp[1] * 0.8, z),
    v3(head[0] + sa[0] * shadeLen + sp[0] * 2.7, head[1] + sa[1] * shadeLen + sp[1] * 2.7, z),
    v3(head[0] + sa[0] * shadeLen - sp[0] * 2.7, head[1] + sa[1] * shadeLen - sp[1] * 2.7, z),
  ];

  const joint: Vec3[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU;
    joint.push(v3(elbow[0] + Math.cos(a) * 0.5, elbow[1] + Math.sin(a) * 0.5, z));
  }

  const lines: Polyline[] = [
    { points: [v3(cx, y + baseH, z), elbow, head] },
    { points: joint, closed: true },
  ];

  return [
    { kind: 'lines', lines },
    { kind: 'plane', points: shade },
    { kind: 'frustum', cx, y0: y, cz: z, rTop: baseR, rBot: baseR, h: baseH },
  ];
}

/** 画框：向后斜靠，里面是一幅极简的山水。 */
function frame({ x, y, w, h, z, rng }: DecorCtx): DecorPart[] {
  const fw = w * 0.84;
  const fh = Math.min(h * 0.78, fw * 1.25);
  const x0 = x + (w - fw) / 2;
  const x1 = x0 + fw;
  const lean = 0.16;
  const zb = z + 1.4;
  const zt = zb - fh * Math.sin(lean);
  const y1 = y + fh * Math.cos(lean);
  const at = (px: number, t: number): Vec3 => {
    // t: 0 = 底边, 1 = 顶边
    const yy = y + (y1 - y) * t;
    const zz = zb + (zt - zb) * t;
    return v3(px, yy, zz);
  };
  const rect = (inset: number): Vec3[] => [
    at(x0 + inset, inset / fh),
    at(x1 - inset, inset / fh),
    at(x1 - inset, 1 - inset / fh),
    at(x0 + inset, 1 - inset / fh),
  ];

  const inner = 1.3;
  const ix0 = x0 + inner;
  const ix1 = x1 - inner;
  const peaks = [
    [ix0, 0.22],
    [ix0 + (ix1 - ix0) * (0.2 + rng() * 0.08), 0.52],
    [ix0 + (ix1 - ix0) * 0.44, 0.3],
    [ix0 + (ix1 - ix0) * (0.62 + rng() * 0.08), 0.62],
    [ix1, 0.26],
  ].map(([px, t]) => at(px, t));

  const sunR = Math.min(fw, fh) * 0.07;
  const sunC = at(ix0 + (ix1 - ix0) * 0.76, 0.78);
  const sun: Vec3[] = Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * TAU;
    return v3(sunC[0] + Math.cos(a) * sunR, sunC[1] + Math.sin(a) * sunR, sunC[2]);
  });

  return [
    { kind: 'plane', points: rect(0) },
    {
      kind: 'lines',
      lines: [{ points: rect(inner), closed: true }, { points: peaks }, { points: sun, closed: true }],
    },
  ];
}

/** 一摞平放的无字书。 */
function stack({ x, y, w, z, rng }: DecorCtx): DecorPart[] {
  const n = 3 + (rng() < 0.4 ? 1 : 0);
  const parts: DecorPart[] = [];
  let yy = y;
  for (let i = 0; i < n; i++) {
    const bw = w * (i === 0 ? 1 : 0.78 + rng() * 0.18);
    const bh = 1.1 + rng() * 1.0;
    const bd = 8 + rng() * 2.5;
    const off = (rng() - 0.5) * (w - bw) * 0.8;
    parts.push({
      kind: 'box',
      cx: x + w / 2 + off,
      cy: yy + bh / 2,
      cz: z + (rng() - 0.5) * 1.2,
      w: bw,
      h: bh,
      d: bd,
      rotZ: (rng() - 0.5) * 0.035,
    });
    yy += bh;
  }
  return parts;
}

/** 座钟：圆盘、两根指针、小支脚。 */
function clock({ x, y, w, h, z }: DecorCtx): DecorPart[] {
  const r = Math.min(w * 0.4, (h - 1.6) / 2, 3.6);
  const cx = x + w / 2;
  const cy = y + 1.5 + r;
  const circle = (rad: number): Vec3[] =>
    Array.from({ length: 40 }, (_, i) => {
      const a = (i / 40) * TAU;
      return v3(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, z);
    });
  const hand = (deg: number, len: number): Vec3[] => {
    const a = ((90 - deg) * Math.PI) / 180;
    return [v3(cx, cy, z), v3(cx + Math.cos(a) * len, cy + Math.sin(a) * len, z)];
  };
  const foot = (side: number): Vec3[] => {
    const a = ((-90 + side * 38) * Math.PI) / 180;
    return [v3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z), v3(cx + side * r * 0.72, y, z)];
  };

  return [
    {
      kind: 'lines',
      lines: [
        { points: hand(305, r * 0.46) },
        { points: hand(60, r * 0.7) },
        { points: foot(-1) },
        { points: foot(1) },
        { points: [v3(cx - r * 0.95, y, z), v3(cx + r * 0.95, y, z)] },
      ],
    },
    { kind: 'plane', points: circle(r) },
    { kind: 'lines', lines: [{ points: circle(r - 0.55), closed: true }] },
  ];
}

/** 书立：一个直角三角形的铁丝支架。 */
function bookend({ x, y, w, h, z }: DecorCtx): DecorPart[] {
  const hh = Math.min(h, 7);
  return [
    {
      kind: 'lines',
      lines: [
        { points: [v3(x, y, z), v3(x, y + hh, z), v3(x + w, y, z)], closed: true },
      ],
    },
  ];
}

/** 杯子：一只马克杯，冒着两缕热气。 */
function cup({ x, y, w, z }: DecorCtx): DecorPart[] {
  const cx = x + w / 2;
  const r = Math.min(w * 0.34, 1.7);
  const h = r * 1.75;
  const rBot = r * 0.84;
  const radiusAt = (yy: number) => rBot + (r - rBot) * ((yy - y) / h);
  const handle: Vec3[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI;
    // 两端正好落在杯身上（按该高度处的杯身半径），中间向外鼓出
    const yy = y + h * 0.45 + Math.sin(a) * h * 0.27;
    handle.push(v3(radiusAt(yy) + Math.cos(a) * r * 0.62, yy, 0));
  }
  const steam = (dx: number, phase: number): Vec3[] =>
    Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return v3(cx + dx + Math.sin(t * Math.PI * 1.6 + phase) * 0.32, y + h + 0.5 + t * 2.7, z);
    });
  return [
    {
      kind: 'radial',
      cx,
      cz: z,
      lines: [{ points: handle }],
    },
    {
      kind: 'lines',
      lines: [{ points: steam(-0.42, 0) }, { points: steam(0.46, 1.4) }],
    },
    { kind: 'frustum', cx, y0: y, cz: z, rTop: r, rBot, h },
  ];
}

/** 地球仪：球体、经纬线和底座。 */
function globe({ x, y, w, h, z }: DecorCtx): DecorPart[] {
  const r = Math.min(w * 0.4, (h - 2.4) / 2, 3.1);
  const cx = x + w / 2;
  const cy = y + 2.1 + r;
  const ellipse = (rx: number, ry: number, rot = 0): Vec3[] =>
    Array.from({ length: 40 }, (_, i) => {
      const a = (i / 40) * TAU;
      const px = Math.cos(a) * rx;
      const py = Math.sin(a) * ry;
      return v3(cx + px * Math.cos(rot) - py * Math.sin(rot), cy + px * Math.sin(rot) + py * Math.cos(rot), z);
    });
  const holder: Vec3[] = [];
  for (let i = 0; i <= 14; i++) {
    const a = ((205 + (i / 14) * 130) * Math.PI) / 180;
    holder.push(v3(cx + Math.cos(a) * r * 1.16, cy + Math.sin(a) * r * 1.16, z));
  }
  const baseY = y + 0.35;
  return [
    {
      kind: 'lines',
      lines: [
        { points: ellipse(r, r), closed: true },
        { points: ellipse(r * 0.46, r), closed: true },
        { points: ellipse(r, r * 0.26, 0.41), closed: true },
        { points: holder },
        { points: [v3(cx, cy - r * 1.16, z), v3(cx, baseY, z)] },
        { points: [v3(cx - r * 0.62, baseY, z), v3(cx + r * 0.62, baseY, z)] },
        { points: [v3(cx - r * 0.45, y, z), v3(cx + r * 0.45, y, z), v3(cx + r * 0.62, baseY, z), v3(cx - r * 0.62, baseY, z)], closed: true },
      ],
    },
  ];
}

const builders: Record<DecorKind, (ctx: DecorCtx) => DecorPart[]> = {
  plant,
  lamp,
  frame,
  stack,
  smallplant,
  clock,
  cup,
  globe,
  bookend,
};

export function buildDecor(kind: DecorKind, ctx: DecorCtx): DecorPart[] {
  return builders[kind](ctx);
}
