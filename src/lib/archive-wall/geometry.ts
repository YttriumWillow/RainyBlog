import * as T from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { BOOK_DEPTH, type DecorKind } from './display';
import type { BookLabel } from './library';
import { SKETCH_SCALE, sketchParts } from './scenery';
import { coverInk, imprint, spineInk } from './lettering';

const half = Math.PI / 2;
type Point = [number, number, number];

function shadowInk(floor: boolean) {
  const { ctx, canvas } = imprint(128, 64, 1);
  const gradient = floor
    ? ctx.createRadialGradient(64, 32, 12, 64, 32, 63)
    : ctx.createLinearGradient(0, 0, 0, 64);
  gradient.addColorStop(0, 'white');
  gradient.addColorStop(floor ? 1 : .45, 'transparent');
  if (floor) ctx.setTransform(1, 0, 0, .5, 0, 16);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, -32, 128, 128);
  return new T.CanvasTexture(canvas);
}

/** 每个场景共用两张静态阴影。只缓存离开镜头的少量摆件，书籍和文字随层释放。 */
export class SceneArt {
  private shadows = new Map<boolean, T.CanvasTexture>();
  private spare = new Map<DecorKind, Drawing[]>();
  take(kind?: DecorKind) {
    const saved = kind && this.spare.get(kind)?.pop();
    if (saved) return saved;
    const art = new Drawing(new T.Group(), this.shadows);
    if (kind) art.decor(kind);
    return art;
  }
  release(art: Drawing, kind?: DecorKind) {
    if (kind) {
      const spares = this.spare.get(kind) ?? [];
      if (spares.length < 2) {
        art.group.removeFromParent();
        spares.push(art);
        this.spare.set(kind, spares);
        return;
      }
    }
    art.dispose();
  }
  dispose() {
    for (const items of this.spare.values()) for (const art of items) art.dispose();
    this.spare.clear();
    for (const shadow of this.shadows.values()) shadow.dispose();
    this.shadows.clear();
  }
}

// 面先写深度，棱线再按屏幕像素绘制。只将面稍向后偏移，避免共面闪烁。
export class Drawing {
  materials = new Map<string, T.MeshBasicMaterial | LineMaterial>();
  colors = new Map<string, T.Color>();
  labels: T.MeshBasicMaterial[] = [];
  reprint?: () => void;
  inks = new Map<T.MeshBasicMaterial, string>();
  private fade = -1;
  private emphasis = false;
  contours: ((camera: T.Vector3) => void)[] = [];
  constructor(public group: T.Group, private shadows?: Map<boolean, T.CanvasTexture>) {}
  fill(key = 'paper') {
    if (!this.materials.has(key))
      this.materials.set(
        key,
        new T.MeshBasicMaterial({
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
          side: T.DoubleSide,
        }),
      );
    return this.materials.get(key) as T.MeshBasicMaterial;
  }
  line(points: number[], parent: T.Object3D = this.group, key = 'edge', width = 1.15) {
    const id = key + ':' + width;
    if (!this.materials.has(id))
      this.materials.set(id, new LineMaterial({ linewidth: width, alphaToCoverage: true }));

    const line = new LineSegments2(
      new LineSegmentsGeometry().setPositions(points),
      this.materials.get(id) as LineMaterial,
    );
    line.renderOrder = 2;
    parent.add(line);
    return line;
  }
  solid(geo: T.BufferGeometry, pos: Point, key = 'paper', edges = true) {
    const mesh = new T.Mesh(geo, this.fill(key));
    mesh.position.set(...pos);
    this.group.add(mesh);
    if (edges) {
      const outline = new T.EdgesGeometry(geo, 24);
      this.line(Array.from(outline.attributes.position.array), mesh);
      outline.dispose();
    }
    return mesh;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, key = 'paper', edges = true) {
    return this.solid(new T.BoxGeometry(w, h, d), [x, y, z], key, edges);
  }
  /** 镂空折板书立。侧板与前沿都有真正的通孔，薄底脚位于书脊前方。 */
  bookend(w: number, h: number, x: number, floor: number) {
    const frame = (width: number, radius: number, rail: number, bottom: number, top: number) => {
      const outline = new T.Shape();
      const r = width / 2, y = h - 3;
      outline.moveTo(-r, 0);
      outline.lineTo(-r, y - radius);
      outline.quadraticCurveTo(-r, y, -r + radius, y);
      outline.lineTo(r - radius, y);
      outline.quadraticCurveTo(r, y, r, y - radius);
      outline.lineTo(r, 0);
      outline.closePath();
      const slot = new T.Path();
      const a = r - rail, b = Math.min(a, 19);
      slot.moveTo(b - a, bottom);
      slot.lineTo(a - b, bottom);
      slot.quadraticCurveTo(a, bottom, a, bottom + b);
      slot.lineTo(a, top - b);
      slot.quadraticCurveTo(a, top, a - b, top);
      slot.lineTo(b - a, top);
      slot.quadraticCurveTo(-a, top, -a, top - b);
      slot.lineTo(-a, bottom + b);
      slot.quadraticCurveTo(-a, bottom, b - a, bottom);
      outline.holes.push(slot);
      return outline;
    };
    const cut = (shape: T.Shape) =>
      new T.ExtrudeGeometry(shape, { depth: 3, curveSegments: 6, bevelEnabled: false });
    const side = cut(frame(136, 14, 13, 22, h - 18));
    side.rotateY(-half);
    // 折边落在左侧窄轨上，侧板不会挡住前面的通孔。只勾一次前沿，避免细线叠黑。
    this.solid(side, [x - w / 2 + 3, floor + 3, -87], 'shade');
    const face = frame(w, 6, 3, h * .18, h * .9);
    const front = this.solid(cut(face), [x, floor + 3, -19], 'metal', false);
    const lines: number[] = [];
    for (const path of [face, ...face.holes]) {
      const points = path.getPoints(6);
      for (let i = 1; i < points.length; i++) {
        lines.push(points[i-1].x, points[i-1].y, 3, points[i].x, points[i].y, 3);
      }
    }
    this.line(lines, front, 'edge', .95);
    this.box(w, 3, 139, x, floor + 1.5, -85.5, 'metal');
    this.box(72, 3, 12, x, floor + 1.5, -10, 'metal');
  }
  theme(palette: Record<string, T.Color>) {
    this.fade = -1;
    for (const [key, color] of Object.entries(palette)) this.colors.set(key, color);
  }
  dim(amount: number, highlight = false) {
    if (amount === this.fade && this.emphasis === highlight) return;
    this.fade = amount;
    this.emphasis = highlight;
    const paint = (color: T.Color, key: string) => {
      const base = this.colors.get(highlight && (key === 'edge' || key === 'ink') ? 'accent' : key)!;
      // 在显示色空间中淡出，黑线在纸色上仍有可读的灰阶。
      color.copy(base);
      if (amount > 0) color.convertLinearToSRGB().lerp(this.colors.get('paperRGB')!, amount).convertSRGBToLinear();
    };
    for (const [key, material] of this.materials) paint(material.color, key.split(':')[0]);
    for (const [material, key] of this.inks) paint(material.color, key);
  }
  ink(canvas: HTMLCanvasElement | T.CanvasTexture, key: string, w: number, h: number, pos: Point, cover = false) {
    const map = canvas instanceof T.CanvasTexture ? canvas : new T.CanvasTexture(canvas);
    map.anisotropy = 4;
    const mat = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
    this.labels.push(mat);
    this.inks.set(mat, key);
    const plane = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    plane.position.set(...pos);
    if (cover) plane.rotation.y = -half;
    plane.renderOrder = 3;
    this.group.add(plane);
    return plane;
  }
  /** 纸上淡墨。书底贴影随取书淡出，内壁上沿稍深。 */
  wash(w: number, h: number, pos: Point, floor = false) {
    let map = this.shadows?.get(floor);
    if (!map) {
      map = shadowInk(floor);
      this.shadows?.set(floor, map);
    }
    const plane = this.ink(map, 'shadow', w, h, pos);
    plane.material.opacity = floor ? .13 : .055;
    if (floor) plane.rotation.x = -Math.PI / 2;
    return plane;
  }
  /** 沿用初版的书堆、钟和地球仪线稿，放在不参与导航的邻格。 */
  sketch(kind: 'stack' | 'clock' | 'globe' | 'frame', seed: number) {
    const parts = sketchParts(kind, seed);
    for (const part of parts) {
      if (part.kind === 'box') {
        const block = this.box(part.w, part.h, part.d, part.cx, part.cy, part.cz);
        block.rotation.z = part.rotZ;
        if (kind === 'stack') {
          const x = -part.w / 2, z = part.d / 2, y = part.h / 2 - .16;
          this.line([x,y,z, x,y,-z, x,-y,z, x,-y,-z, x,-y,z-.17, x,y,z-.17], block, 'fine', .85);
        }
      } else if (part.kind === 'lines' || part.kind === 'plane') {
        // 给画框和钟面补上不透光的纸面，背板与层板的接缝就不会穿过画心。
        if (part.kind === 'plane') {
          const board = new T.BufferGeometry();
          board.setAttribute('position', new T.Float32BufferAttribute(part.points.flat(), 3));
          const triangles: number[] = [];
          for (let i = 2; i < part.points.length; i++) triangles.push(0, i - 1, i);
          board.setIndex(triangles);
          this.solid(board, [0, 0, -.14], 'paper', false);
        }
        const lines = part.kind === 'plane' ? [{ points: part.points, closed: true }] : part.lines;
        const segments: number[] = [];
        for (const { points, closed } of lines) {
          for (let i = 1; i < points.length; i++) segments.push(...points[i-1], ...points[i]);
          if (closed) segments.push(...points.at(-1)!, ...points[0]);
        }
        if (segments.length) this.line(segments);
      }
    }
    this.group.scale.setScalar(SKETCH_SCALE);
  }
  volume(w: number, h: number, { id, tone, title, band, diamond, featured, series }: BookLabel, flat: boolean, passing = false) {
    const d = BOOK_DEPTH, r = w / 2, b = d / 2;
    const paper = tone === 'jiang' ? 'reverse' : 'ink';
    // 两块封皮包住微微内缩的书芯。独立画外轮廓，避免书脊接缝产生多重黑线。
    this.box(w - 5, h - 6, d - 8, 0, 0, 0, 'page', false);
    for (const sign of [-1, 1]) this.box(2.5, h, d, sign * (r - 1.25), 0, 0, tone, false);
    this.box(w, h, 3, 0, 0, b - 1.5, tone, false);
    const edges: number[] = [];
    const pages: number[] = [];
    const y = h / 2;
    for (const sign of [-1, 1]) {
      const x = r * sign, inner = (r - 2.5) * sign;
      edges.push(x,-y,b, x,y,b, x,-y,-b, x,y,-b,
        x,-y,b, x,-y,-b, x,y,b, x,y,-b, inner,-y,-b, inner,y,-b);
      for (const end of [-y, y]) {
        edges.push(inner,end,b-3, inner,end,-b, inner,end,-b, x,end,-b);
      }
      const top = sign * y;
      edges.push(-r,top,b, r,top,b, -r,top,b-3, r,top,b-3);
      // 书芯在封皮内缩三毫米。书口、天头和地脚的棱在转动时也要连成一圈。
      const u = r - 2.5, v = y - 3;
      edges.push(-u,sign*v,-b+4, u,sign*v,-b+4, sign*u,-v,-b+4, sign*u,v,-b+4);
    }
    this.line(edges, this.group, 'edge', 1.22);
    for (const f of [.18,.28,.54,.59,.82]) {
      const x = (w - 5) * (f - .5);
      pages.push(x,y-2.9,-b+4, x,y-2.9,b-4, x,-y+2.9,-b+4, x,-y+2.9,b-4);
    }
    this.line(pages, this.group, 'fine', .65);
    if (featured) this.solid(new T.CircleGeometry(2.25, 20), [0,-y+6,b+.56], tone === 'jiang' ? 'reverse' : 'accent', false);
    const printSpine = (scale = 4) => spineInk(title, w, h, band, flat, diamond, series, scale);
    const spine = this.ink(printSpine(passing ? 1 : 4), paper, w, h, [0,0,b+.35]);
    // 只在取书时印制大封面，避免为整架书创建高分辨率纹理。
    let cover: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial> | undefined;
    let frame: typeof cover;
    let seal: T.Mesh | undefined;
    let marker: T.Mesh | undefined;
    let finishedMark: T.Mesh | undefined;
    let fold: T.Mesh | undefined, revision: T.Mesh | undefined;
    // 下载字体期间可以用本机宋体看书。字形就绪时只换印版，保留位置、阴影和取书进度。
    this.reprint = () => {
      const map = spine.material.map!;
      const image = printSpine();
      // 从途经层切到停靠层时贴图尺寸改变，先释放旧的 WebGL 存储。
      if (passing) {
        map.dispose();
        passing = false;
      }
      map.image = image;
      map.needsUpdate = true;
      if (cover) {
        cover.material.map!.image = coverInk(title, id, d, h);
        cover.material.map!.needsUpdate = true;
      }
    };
    return (pull: number, marked: boolean, illustrated = false, finished = false, saved = false, revised = false) => {
      // 管理器和读到一半的卷册共用书签。读完仅留下小圆印。
      if (marked && !marker) {
        const ribbon = new T.BufferGeometry();
        ribbon.setAttribute('position', new T.Float32BufferAttribute([
          -5,0,0, -5,-14,0, 0,-10,0, 5,-14,0, 5,0,0,
        ], 3));
        ribbon.setIndex([0,1,2, 0,2,4, 2,3,4]);
        marker = this.solid(ribbon, [0, y, b + .6], tone === 'jiang' ? 'reverse' : 'accent', false);
        this.fade = -1;
      }
      if (marker) marker.visible = marked;
      if (finished && !finishedMark) {
        finishedMark = this.solid(new T.RingGeometry(2.35, 3.65, 24), [0, y - 7, b + .6],
          tone === 'jiang' ? 'reverse' : 'accent', false);
        this.fade = -1;
      }
      if (finishedMark) finishedMark.visible = finished;
      // 折角和修订印落在书脊两侧，给中央的布签和小圆印留白。
      if (saved && !fold) {
        const side = Math.min(w * .32, 14);
        const corner = new T.BufferGeometry();
        corner.setAttribute('position', new T.Float32BufferAttribute([0,0,0, -side,0,0, 0,-side,0], 3));
        fold = this.solid(corner, [r - .8, y - .8, b + .55], tone === 'jiang' ? 'reverse' : 'metal', false);
        this.line([-side,0,.28, 0,-side,.28], fold, tone === 'jiang' ? 'reverse' : 'fine', .9);
        this.fade = -1;
      }
      if (fold) fold.visible = saved;
      if (revised && !revision) {
        revision = this.solid(new T.PlaneGeometry(3.5, 11), [-r + 3.5, y - 9, b + .65],
          tone === 'jiang' ? 'reverse' : 'accent', false);
        this.fade = -1;
      }
      if (revision) revision.visible = revised;
      if (pull > 0 && illustrated && !frame) {
        frame = this.ink(coverInk(title, id, d, h, true), paper, d, h, [-r-.32,0,0], true);
        this.fade = -1;
      }
      if (frame) {
        frame.visible = illustrated && pull > 0;
        frame.material.opacity = pull;
      }
      if (pull > 0 && !illustrated && !cover) {
        cover = this.ink(coverInk(title, id, d, h), paper, d, h, [-r-.32,0,0], true);
        seal = this.solid(new T.CircleGeometry(7.3, 48), [-r-.42, h*.025, -d*.285], tone === 'jiang' ? 'reverse' : 'accent', false);
        seal.rotation.y = -half;
        this.fade = -1;
      }
      if (cover && seal) {
        cover.visible = pull > 0 && !illustrated;
        cover.material.opacity = pull;
        seal.visible = pull > .55 && !illustrated;
      }
    };
  }
  dispose() {
    this.group.removeFromParent();
    this.group.traverse((obj) => {
      if (obj instanceof T.Mesh) obj.geometry.dispose();
    });
    for (const mat of this.materials.values()) mat.dispose();
    for (const mat of this.labels) {
      if (!this.shadows || this.inks.get(mat) !== 'shadow') mat.map?.dispose();
      mat.dispose();
    }
  }
  decor(kind: DecorKind) {
    const cylinder = (r: number, h: number, pos: Point, key = 'paper', top = r, n = 48) => {
      const mesh = this.solid(new T.CylinderGeometry(top, r, h, n), pos, key);
      if (n > 12) {
        const sides = [-1, 1].map(() => this.line([r, -h / 2, 0, top, h / 2, 0], mesh));
        this.contours.push((camera) => {
          const p = mesh.worldToLocal(camera.clone());
          const radius = (top + r) / 2 + (p.y * (top - r)) / h;
          const cosine = radius / Math.hypot(p.x, p.z);
          for (const [i, side] of sides.entries()) {
            side.visible = Math.abs(cosine) < 1;
            if (side.visible) side.rotation.y = Math.atan2(-p.z, p.x) + (i ? 1 : -1) * Math.acos(cosine);
          }
        });
      }
      return mesh;
    };
    const disc = (r: number, h: number, pos: Point, key = 'paper') => {
      const part = cylinder(r, h, pos, key);
      part.rotation.x = half;
      return part;
    };
    const rod = (a: Point, b: Point, r = 3) => {
      const start = new T.Vector3(...a),
        delta = new T.Vector3(...b).sub(start);
      const part = cylinder(r, delta.length(), start.addScaledVector(delta, 0.5).toArray(), 'shade');
      part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
    };
    const arc = (r: number, t: number, pos: Point, angle: number) => {
      const part = this.solid(new T.TorusGeometry(r, t, 12, 40, Math.PI), pos, 'shade', false);
      part.rotation.z = angle;
      for (const radius of [r - t, r + t]) {
        const pts: number[] = [];
        for (let i = 0; i < 40; i++)
          for (const j of [i, i + 1])
            pts.push(radius * Math.cos((j * Math.PI) / 40), radius * Math.sin((j * Math.PI) / 40), 0);
        this.line(pts, part);
      }
    };
    switch (kind) {
      case 'speaker':
        this.box(90, 150, 97, 0, 75, 0, 'shade');
        this.box(84, 144, 3, 0, 75, 49, 'paper');
        for (const [y, r] of [
          [48, 35],
          [112, 17],
        ]) {
          disc(r, 5, [0, y, 53], 'shade');
          disc(r * 0.81, 1, [0, y, 55.6], 'recess');
          disc(r * 0.4, 3, [0, y, 57], 'zhe');
        }
        break;
      case 'camera':
        this.box(104, 62, 40, 0, 31, 0, 'shade');
        this.box(104, 14, 40, 0, 69, 0);
        this.box(32, 13, 24, -22, 82, 0);
        this.box(20, 8, 3, -22, 82, 13, 'recess');
        cylinder(10, 7, [32, 79, 0], 'zhe');
        for (const [i, r] of [28, 25, 22, 16, 10].entries())
          disc(r, 7, [5, 33, 23 + 7 * i], i % 2 ? 'shade' : 'recess');
        break;
      case 'headphones':
        cylinder(31, 7, [0, 3.5, 0], 'shade');
        rod([0, 7, 0], [0, 147, 0]);
        this.box(32, 6, 21, 0, 150, 0);
        arc(39, 4, [0, 114, 0], 0);
        for (const sign of [-1, 1]) {
          rod([sign * 39, 114, 0], [sign * 39, 75, 0]);
          for (const [x, r] of [
            [38, 26],
            [25, 29],
          ])
            cylinder(r, 14, [sign * x, 73, 0], x === 25 ? 'zhe' : 'paper').rotation.z = half;
        }
        break;
      case 'lamp':
        cylinder(32, 10, [0, 5, 0], 'shade', 29);
        rod([0, 9, 0], [-36, 96, 0], 4);
        rod([-36, 96, 0], [16, 153, 0], 4);
        disc(7, 11, [-36, 96, 0], 'zhe');
        cylinder(29, 37, [18, 137, 0], 'paper', 12).rotation.z = -0.38;
        break;
      case 'mug':
        arc(21, 4, [13, 38, 0], -half);
        cylinder(25, 76, [-11, 38, 0], 'paper', 29);
        cylinder(25, 1, [-11, 76.2, 0], 'recess');
        this.solid(new T.CircleGeometry(23, 48), [-11, 77, 0], 'brew', false).rotation.x = -half;
        break;
      case 'plant': {
        cylinder(22, 4, [0, 2, 0], 'shade');
        cylinder(25, 48, [0, 28, 0], 'paper', 32);
        cylinder(34, 6, [0, 53, 0]);
        cylinder(29, 1, [0, 56, 0], 'recess');
        // 叶脉是二次曲线，两边向后折起。枝叶伸向不同深度，根部插入盆土。
        const leaf = (x: number, y: number, z: number, bow: number, w: number, color: string) => {
          const root = new T.Vector3(x * .19, 55, z * .24);
          const curve = new T.QuadraticBezierCurve3(root,
            new T.Vector3(x * .36, y + bow, z * .34), new T.Vector3(x, y, z));
          const positions: number[] = [], indices: number[] = [], edges: number[] = [], midrib: number[] = [];
          for (let j = 0; j <= 20; j++) {
            const t = j / 20;
            const p = curve.getPoint(t);
            const tangent = curve.getTangent(t);
            const side = new T.Vector3(tangent.y, -tangent.x, .35).normalize();
            const a = t < .23 ? 0 : Math.sin(Math.PI * (t - .23) / .77);
            const span = w * Math.pow(Math.max(0, a), .88);
            for (const k of [-1, 0, 1]) {
              const v = p.clone().addScaledVector(side, k * span);
              v.z -= Math.abs(k) * span * .27;
              if (j) {
                const start = positions.length - 9;
                if (span || !k) {
                  const line = k === 0 ? midrib : edges;
                  line.push(...positions.slice(start, start+3), ...v.toArray());
                }
                const i = start / 3;
                if (k < 1 && span) indices.push(i, i+1, i+3, i+3, i+1, i+4);
              }
              positions.push(...v.toArray());
            }
          }
          const geo = new T.BufferGeometry();
          geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
          geo.setIndex(indices);
          this.solid(geo, [0,0,0], color, false);
          this.line(edges, this.group, 'edge', 1.05);
          this.line(midrib, this.group, 'fine', .85);
        };
        leaf(-22, 138, -19, 4, 10, 'zhe');
        leaf(17, 148, -14, 2, 9, 'paper');
        leaf(40, 104, -3, 27, 9, 'dai');
        leaf(-43, 112, 3, 16, 10, 'paper');
        leaf(4, 120, 17, 7, 12, 'paper');
        leaf(-34, 83, 19, 25, 8, 'dai');
        leaf(32, 90, 24, 22, 8, 'paper');
        break;
      }
    }
  }
}
