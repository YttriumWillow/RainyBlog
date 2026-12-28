const SHELF_SKEW_DEG = 8;

// Screen axes: +x right, +y down, +z towards the reader. Angles in degrees.
export interface Point {
  x: number;
  y: number;
}
interface Vertex extends Point {
  z: number;
}
export interface BookSize {
  width: number;
  height: number;
  depth: number;
  shelfOffset?: Point;
}
export interface Anchor extends Point {
  scale: number;
  lean: number;
}
export interface Focus extends Point {
  height: number;
}
export const PULL_END = 0.42;
const rad = Math.PI / 180;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function rotateX({ x, y, z }: Vertex, angle: number) {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  return { x, y: y * c - z * s, z: y * s + z * c };
}
export function rotateY({ x, y, z }: Vertex, angle: number) {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  return { x: x * c + z * s, y, z: z * c - x * s };
}
export function rotateZ({ x, y, z }: Vertex, angle: number) {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad);
  return { x: x * c - y * s, y: x * s + y * c, z };
}

const quads = {
  spine: [0, 1, 2, 3],
  cover: [1, 5, 6, 2],
  top: [4, 5, 1, 0],
  fore: [5, 4, 7, 6],
  back: [4, 0, 3, 7],
  bottom: [3, 2, 6, 7],
};
type Side = keyof typeof quads;

export function signedArea(points: Point[]) {
  return (
    points.reduce((area, p, i) => {
      const next = points[(i + 1) % points.length];
      return area + p.x * next.y - p.y * next.x;
    }, 0) / 2
  );
}

export function extractionPose(
  t: number,
  size: BookSize,
  anchor: Anchor,
  focus: Focus,
  tilt: Point = { x: 0, y: 0 },
) {
  const pull = smooth(Math.min(1, t / PULL_END));
  const turn = smooth(Math.max(0, (t - PULL_END) / (1 - PULL_END)));
  const arc = 4 * turn * (1 - turn);
  const { depth, height } = size;
  const focal = 7 * height;
  return {
    pull,
    turn,
    focal,
    tx: mix(anchor.x, focus.x, turn),
    ty: mix(anchor.y - 3.5 * smooth(Math.min(1, t / 0.14)), focus.y, turn) - arc * focus.height * 0.085,
    tz: (depth + 6) * pull + turn * depth * 0.32,
    // Compensate for the dolly at the focal point. Keep natural magnification during the pull.
    scale: mix(anchor.scale, (focus.height / height) * (1 - (1.32 * depth + 6) / focal), turn),
    // Unwind counter-clockwise from the left-sloping shelf (+8deg -> 0deg) and turn cover toward reader.
    pitch: (-7 + tilt.y) * turn,
    yaw: (-68 + tilt.x) * turn,
    roll: SHELF_SKEW_DEG * (1 - turn),
    lean: anchor.lean * (1 - turn),
  };
}

export function projectBook(size: BookSize, pose: ReturnType<typeof extractionPose>) {
  const { width: w, height: h, depth: d } = size;
  const { tx, ty, tz, focal, scale, turn, pull, pitch, yaw, roll, lean } = pose;
  // Clip to the mouth of the slot until the trailing edge is clear. The pivot
  // moves from spine centre to mass centre as the hand turns the book.
  const exposed = size.shelfOffset ? d : Math.min(tz, d);
  // Blend the orthographic shelf drawing into the perspective camera.
  const shelfWeight = size.shelfOffset ? 1 - pull : 0;
  function project(x: number, y: number, z: number) {
    const p = rotateX(rotateY({ x: x - w / 2, y: y - h / 2, z: z + (turn * d) / 2 }, yaw), pitch);
    const depth = p.z + tz;
    const k = (scale * focal) / (focal - depth * (1 - shelfWeight));
    // Off-axis shelf view. A pure +Z slide reveals the top and cover progressively.
    const local = rotateZ(
      {
        x: p.x - depth * .245 * (1 - turn) * (1 - shelfWeight) - z/d * (size.shelfOffset?.x ?? 0) * shelfWeight,
        y: p.y + depth * .125 * (1 - turn) * (1 - shelfWeight) + z/d * (size.shelfOffset?.y ?? 0) * shelfWeight,
        z: depth,
      },
      lean,
    );
    // R(roll) * residual basis equals CSS skewY(+roll) at rest.
    const c = Math.cos(roll * rad);
    const v = rotateZ(
      { x: local.x / c + Math.sin(roll * rad) * local.y, y: c * local.y, z: depth },
      roll,
    );
    return { x: tx + k * v.x, y: ty + k * v.y, z: depth };
  }
  const section = (z: number) => [
    project(0, 0, z),
    project(w, 0, z),
    project(w, h, z),
    project(0, h, z),
  ];
  const front = section(0);
  const vertices = [...front, ...section(-d)];
  const clipped = exposed < d ? [...front, ...section(-exposed)] : vertices;
  const faces = (Object.keys(quads) as Side[])
    .map((side) => {
      const points = quads[side].map((i) => clipped[i]);
      return { side, points, depth: points.reduce((n, p) => n + p.z, 0) / 4 };
    })
    .filter((face) => signedArea(face.points) > 1e-5)
    .sort((a, b) => a.depth - b.depth);
  const visible = (side: Side) => faces.some((face) => face.side === side);
  const xs = clipped.map((p) => p.x),
    ys = clipped.map((p) => p.y);
  const bounds = {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };

  // Each visible detail uses the same camera and near slot cut as its parent face.
  const thread: Point[][] = [],
    pages: Point[][] = [],
    label: Point[][] = [];
  function binding(at: (u: number, v: number) => Point, line: number, edge: number) {
    thread.push([at(line, 0), at(line, h)]);
    for (let i = 1; i <= 4; i++) thread.push([at(line, (i * h) / 5), at(edge, (i * h) / 5)]);
  }
  const spine = (u: number, v: number) => project(u, v, 0);
  const cover = (u: number, v: number) => project(w, v, -u);
  if (visible('spine')) binding(spine, w * 0.76, w);
  if (visible('cover') && exposed >= d * 0.105) binding(cover, d * 0.105, 0);
  if (visible('cover') && exposed >= d * 0.58) {
    const frame = (a: number, b: number, y: number) => [
      cover(a, y),
      cover(b, y),
      cover(b, h - y),
      cover(a, h - y),
      cover(a, y),
    ];
    label.push(frame(d * 0.58, d * 0.86, h * 0.078), frame(d * 0.605, d * 0.835, h * 0.095));
  }
  // Inset the leaves between projecting boards, in book coordinates.
  const blocks: Point[][] = [];
  const board = Math.min(2.4, w*.08);
  function paper(at: (x:number, t:number) => Point) {
    blocks.push([at(board,0), at(w-board,0), at(w-board,1), at(board,1)]);
    for (const f of [.13,.22,.41,.57,.63,.82]) pages.push([at(w*f,0),at(w*f,1)]);
  }
  if (visible('top') && exposed > 7) {
    paper((x,t) => project(x, 1.1, -mix(4, exposed-2,t)));
  }
  if (visible('fore')) {
    paper((x,t) => project(x, mix(1.1,h-1.1,t), -d+2));
  }
  // Local basis for a narrow vertical text strip. Match the two ends of the
  // centreline and sample its transverse scale at mid-height.
  function title(at: (u: number, v: number) => Point, u: number) {
    const a = at(u, h * 0.15),
      b = at(u, h * 0.85);
    const l = at(u - 0.5, h / 2),
      r = at(u + 0.5, h / 2);
    return [
      r.x - l.x,
      r.y - l.y,
      (b.x - a.x) / (h * 0.7),
      (b.y - a.y) / (h * 0.7),
      (a.x + b.x) / 2,
      (a.y + b.y) / 2,
    ];
  }
  return {
    vertices,
    faces,
    bounds,
    thread,
    pages,
    blocks,
    label,
    pull,
    base: [clipped[3], clipped[2], clipped[6], clipped[7]],
    spineTitle: visible('spine') ? title(spine, w * 0.38) : null,
    coverTitle: label.length ? title(cover, d * 0.72) : null,
    sideAnchor: cover(exposed, h * 0.54),
    bottomAnchor: cover(exposed / 2, h),
  };
}
