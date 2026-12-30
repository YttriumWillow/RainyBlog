import * as T from 'three';
import { scenePixelRatio } from './startup';
import { SceneArt, type Drawing } from './geometry';
import { loadSpineFont } from './lettering';
import { scenerySketch } from './scenery';
import { BOOK_DEPTH as DEPTH, fitCover, printArea, type DecorKind } from './display';
import { previewSrc } from '../images';
import type { SceneBay, SceneModel, ShelfItems as Items } from './library';
import { BOARD_THICKNESS as B, TIER_HEIGHT as H } from './path';
import { cameraOnPath, type ShelfCamera } from './navigation';

export { spring } from './path';
const smooth = (t: number) => T.MathUtils.smoothstep(t, 0, 1);

export function restPose(book: Items['books'][number]) {
  // 旋转后包围盒的中心仍是书心。最低角落在层板上，左右极值沿用布局的接触点。
  const angle = (-book.angle * Math.PI) / 180;
  return {
    angle,
    x: book.x + book.width / 2,
    y: (book.height * Math.cos(angle) + book.widthUnits * Math.abs(Math.sin(angle))) / 2,
  };
}

export function motion(t: number) {
  return { pull: smooth(t / 0.42), turn: smooth((t - 0.42) / 0.58) };
}

/** 原生图片不参与 WebGL 的深度测试。只在装帧面越过书架且朝向镜头时显影。 */
export function jacketOpacity(pull: number, book: T.Quaternion, camera: T.Quaternion) {
  if (pull <= .88) return 0;
  const outward = new T.Vector3(-1, 0, 0).applyQuaternion(book);
  const toEye = new T.Vector3(0, 0, 1).applyQuaternion(camera);
  return smooth((pull - .88) / .12) * smooth((outward.dot(toEye) - .01) / .12);
}

const DEPTH_BOARD = 226;
const CAMERA_DISTANCE = 4000;
const WAVE_TIME = .48;

export function placeCamera(
  camera: T.PerspectiveCamera | T.OrthographicCamera,
  w: number, h: number, width: number, cx: number, cy: number, zoom: number,
  editor = false,
) {
  // 延续旧版轴测投影。收窄屏幕时稍微转向正面，给书脊多留宽度。
  const portrait = w / h < .95;
  const yaw = T.MathUtils.degToRad(portrait ? -19 : -27);
  const pitch = T.MathUtils.degToRad(portrait ? 12 : 16);
  const height = Math.max(editor ? 465 : 650, width * (portrait || editor ? 1.015 : 1.13) * h / w)
    * (1 + .065 * (1 - zoom));
  const target = new T.Vector3(cx, -cy, 0);
  let distance = CAMERA_DISTANCE;
  if (camera instanceof T.OrthographicCamera) {
    camera.top = height / 2;
    camera.bottom = -camera.top;
    camera.right = height * w / h / 2;
    camera.left = -camera.right;
  } else {
    camera.aspect = w / h;
    distance = (height * 1.17) / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)));
  }
  camera.position.setFromSphericalCoords(distance, Math.PI / 2 - pitch, yaw).add(target);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

function paletteOf(canvas: HTMLCanvasElement) {
  const css = getComputedStyle(canvas);
  const read = (name: string) => new T.Color(css.getPropertyValue('--' + name).trim());
  const paper = read('paper'), ink = read('ink'), accent = read('accent');
  const dark = document.documentElement.dataset.theme === 'dark';
  const paperRGB = paper.clone().convertLinearToSRGB();
  const mix = (color: T.Color, amount: number) =>
    paperRGB.clone().lerp(color.clone().convertLinearToSRGB(), amount).convertSRGBToLinear();
  return {
    paper, paperRGB, ink, accent, edge: mix(ink, .93), fine: mix(ink, .55),
    page: mix(ink, .025), reverse: read('on-crimson'),
    shadow: new T.Color(0x201b13), brew: mix(ink, .48),
    metal: mix(ink, .16), shade: mix(ink, dark ? .055 : .035), recess: mix(ink, dark ? .082 : .055),
    xuan: paper, zhe: read('paper-2'), yanzhi: mix(accent, .12),
    dai: mix(new T.Color('#718279'), .16), jiang: read('crimson'),
  };
}

function addVolume(art: Drawing, baseArt: Drawing, bay: SceneBay, j: number, passing: boolean) {
  const book = bay.books[j], label = bay.labels[j];
  const floor = -bay.y - H + B / 2;
  const group = art.group;
  group.userData.book = label.id;
  const cover = art.volume(book.widthUnits, book.height, label, book.tilt === 'flat', passing);
  const { angle, x, y } = restPose(book);
  const base = new T.Vector3(bay.x + B/2 + x, floor + y, -DEPTH/2 - 16);
  const shadow = baseArt.wash(book.width + 45, DEPTH + 50, [base.x + 8, floor + .35, base.z], true);
  return {
    group, cover, shadow, base, angle, id: label.id, index: bay.index, book,
    artwork: label.cover,
    t: 0, hover: 0, wave: WAVE_TIME, target: new T.Vector3(0, 0, 1),
  };
}

type Volume = ReturnType<typeof addVolume>;
type Hit = { index: number; book?: string };

/** 每层连续横梁、错缝隔板和相邻格的小物件。只实例化镜头附近的层。 */
function buildRow(scene: T.Scene, model: SceneModel, row: number, background: SceneModel['scenery'], passing: boolean, pool: SceneArt) {
  const drawings: { art: Drawing; index: number; kind?: DecorKind }[] = [];
  function drawing(index: number, kind?: DecorKind) {
    const art = pool.take(kind);
    art.group.userData.index = index;
    drawings.push({ art, index, kind });
    scene.add(art.group);
    return art;
  }
  const bays = row < 0 ? [] : model.bays.slice(row * 2, row * 2 + 2);
  const structure = drawing(-1), depth = DEPTH_BOARD;
  const cells = [...bays, ...background];
  const floor = -(row + 1) * H + B/2;
  const cy = -(row + .5) * H;
  const beam = (y: number) => structure.box(11000, B, depth, 500, y, -depth/2);
  beam(-row * H);
  if (row === Math.ceil(model.bays.length/2)) beam(-(row + 1) * H);
  const joints = new Set<number>();
  for (const cell of cells) {
    structure.box(cell.w - B, H - B, 4, cell.cx, cy, -depth - 2, 'recess', false);
    structure.wash(cell.w - B, H - B, [cell.cx, cy, -depth + .2]);
    for (const x of [cell.x, cell.x + cell.w]) {
      if (joints.has(x)) continue;
      joints.add(x);
      const panel = structure.box(B, H - B, depth, x, cy, -depth/2, 'shade', false);
      const lines: number[] = [];
      for (const u of [-B / 2, B / 2]) {
        for (const z of [-depth/2, depth/2]) lines.push(u, (B-H)/2, z, u, (H-B)/2, z);
        lines.push(u, (B-H)/2, -depth/2, u, (B-H)/2, depth/2);
      }
      structure.line(lines, panel);
    }
  }
  for (const cell of background) {
    const sketch = scenerySketch(cell);
    if (!sketch) continue;
    const { kind, center, seed } = sketch;
    const art = drawing(-2, kind === 'lamp' ? kind : undefined);
    art.group.position.set(center, floor, -105);
    if (kind !== 'lamp') art.sketch(kind, seed);
  }
  const nodes = bays.flatMap((bay) => {
    const x = bay.x + B/2;
    const art = drawing(bay.index);
    for (const end of bay.bookends) {
      const mid = x + end.x + end.width/2;
      art.bookend(end.width, end.height, mid, floor);
      art.wash(104, 45, [mid, floor + .25, -18], true);
    }
    for (const item of bay.decors) {
      const decor = drawing(bay.index, item.kind);
      const dx = x + item.x + item.width/2;
      decor.group.position.set(dx, floor, -100);
      art.wash(item.width * 1.6, 125, [dx + 7, floor + .3, -100], true);
    }
    return bay.books.map((_, j) => addVolume(drawing(bay.index), art, bay, j, passing));
  });
  const solids: T.Mesh[] = [];
  for (const { art } of drawings) {
    art.group.traverse((obj) => {
      if (obj instanceof T.Mesh && obj.material instanceof T.MeshBasicMaterial && !obj.material.transparent) {
        solids.push(obj);
      }
    });
  }
  return { drawings, nodes, solids, passing };
}

interface Reader {
  hud: HTMLElement;
  jacket: HTMLImageElement;
  leader: SVGSVGElement;
  onHover: (id: string | null, x: number, y: number) => void;
}

/** 管理器只预览当前格，使用相同的实体、镜头和拾取逻辑，不引入首页的滚动和取书事件。 */
export function mountScene(canvas: HTMLCanvasElement, model: SceneModel, reader?: Reader) {
  let { bays } = model;
  let heading: HTMLElement | null | undefined;
  let dot: SVGCircleElement | null | undefined, line: SVGPathElement | null | undefined;
  let jacket: HTMLImageElement | undefined;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
  const world = new T.Scene();
  const pool = new SceneArt();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, CAMERA_DISTANCE * 2);
  const rows = new Map<number, ReturnType<typeof buildRow>>();
  const sceneryByRow = new Map<number, SceneModel['scenery']>();
  function indexScenery() {
    sceneryByRow.clear();
    for (const cell of model.scenery) {
      if (!sceneryByRow.has(cell.row)) sceneryByRow.set(cell.row, []);
      sceneryByRow.get(cell.row)!.push(cell);
    }
  }
  indexScenery();
  const pointer = new T.Vector2(), tilt = new T.Vector2(), ray = new T.Raycaster();
  let palette = paletteOf(canvas);
  world.background = palette.paper;
  let width = 0, height = 0, focused = 0;
  let lowPower = false;
  let destination: number | undefined;
  let center = cameraOnPath(bays, 0);
  let selected: string | null = null, hovered: string | null = null;
  let marked: string | null = null;
  let records: ReadonlyMap<string, { percent: number }> = new Map();
  let saved: ReadonlySet<string> = new Set(), revised: ReadonlySet<string> = new Set();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let inside = false, last = 0, raf = 0, disposed = false, suspended = false;
  let hitDirty = true, aimed: Hit | null = null;
  let visible: ReturnType<typeof buildRow>[] = [];

  function request() {
    if (!raf && !disposed && !suspended) raf = requestAnimationFrame(render);
  }
  function bindReader(next?: Reader) {
    if (jacket) {
      jacket.hidden = true;
      jacket.onload = jacket.onerror = null;
    }
    reader = next;
    heading = reader?.hud.parentElement!.querySelector<HTMLElement>('.shelf-heading');
    dot = reader?.leader.querySelector('circle');
    line = reader?.leader.querySelector('path');
    jacket = reader?.jacket;
    if (jacket) jacket.onload = jacket.onerror = request;
  }
  bindReader(reader);
  function refreshPointer() {
    hitDirty = true;
    request();
  }
  function clearRows() {
    for (const row of rows.values()) for (const { art } of row.drawings) art.dispose();
    pool.dispose();
    rows.clear();
    visible = [];
  }
  function refreshPalette() {
    palette = paletteOf(canvas);
    world.background = palette.paper;
    for (const row of rows.values()) for (const { art } of row.drawings) art.theme(palette);
    request();
  }
  const observer = new MutationObserver(refreshPalette);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function point(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((2 * (e.clientX - rect.left)) / width - 1, 1 - (2 * (e.clientY - rect.top)) / height);
  }
  function movePointer(e: PointerEvent) {
    inside = e.pointerType !== 'touch' && !e.buttons;
    point(e);
    refreshPointer();
  }
  function leave() {
    inside = false;
    pointer.set(0, 0);
    refreshPointer();
  }
  canvas.addEventListener('pointermove', movePointer);
  canvas.addEventListener('pointerleave', leave);

  function pick(): Hit | null {
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(visible.flatMap(row => row.solids), false)[0];
    if (!hit) return null;
    let obj: T.Object3D | null = hit.object;
    while (obj && obj.userData.index === undefined) obj = obj.parent;
    if (obj && obj.userData.index >= 0) return { index: obj.userData.index, book: obj.userData.book };
    // 点击相邻书格的背板也可以定位。
    if (hit.point.z < -DEPTH_BOARD + 1) {
      const bay = bays.find(b => b.x < hit.point.x && b.x + b.w > hit.point.x &&
        b.y < -hit.point.y && b.y + H > -hit.point.y);
      if (bay) return { index: bay.index };
    }
    return null;
  }

  function updateRows(row: number) {
    const radius = Math.max(1, Math.ceil((camera.top + 160) / H));
    const start = Math.max(-1, Math.floor(row) - radius);
    const end = Math.min(Math.ceil(bays.length / 2), Math.ceil(row) + radius);
    for (const [i, layer] of rows) {
      if (i < start || i > end) {
        for (const { art, kind } of layer.drawings) pool.release(art, kind);
        rows.delete(i);
      }
    }
    for (let i = start; i <= end; i++) {
      // 长距离定位途中只用低分辨率书脊，不为一闪而过的层请求字形。
      // 目标附近照常绘制。若中途被拖动或滚轮打断，就地恢复清晰字形。
      const passing = destination !== undefined && Math.abs(i - destination) > radius + 1;
      const existing = rows.get(i);
      if (existing && (!existing.passing || passing)) continue;
      const layer = existing ?? buildRow(world, model, i, sceneryByRow.get(i) ?? [], passing, pool);
      if (!existing) {
        for (const { art } of layer.drawings) art.theme(palette);
        rows.set(i, layer);
      } else {
        layer.passing = false;
        for (const { art } of layer.drawings) art.reprint?.();
      }
      if (passing || !reader || i < 0) continue;
      const fonts = loadSpineFont(bays.slice(i * 2, i * 2 + 2).flatMap(bay => bay.labels.map(label => label.title)));
      void fonts?.then(loaded => {
        if (!loaded || rows.get(i) !== layer) return;
        for (const { art } of layer.drawings) art.reprint?.();
        request();
      });
    }
    visible = [...rows.values()];
  }

  function inspect(n: Volume, turn: number) {
    if (!reader || !heading || !dot || !line) return;
    const { hud, leader } = reader;
    // 以卡片的真实位置判断横排或竖排。放回时卡片已经隐藏，要沿用取出时的位置。
    let below = false, endX = 0, endY = 0;
    if (n.id === selected && !hud.hidden) {
      const rect = hud.getBoundingClientRect();
      const stage = canvas.getBoundingClientRect();
      endX = rect.left - stage.left;
      endY = rect.top - stage.top + rect.height * .36;
      below = Math.abs(endX + rect.width / 2 - width / 2) < 2;
      const top = below ? heading.getBoundingClientRect().bottom - stage.top : 0;
      const bottom = below ? rect.top - stage.top : height;
      const targetH = below ? Math.min(Math.max(1, bottom - top - 28), height * .34) : height * .61;
      const ratio = Math.min(targetH / n.book.height, (below ? width : endX) * .66 / (DEPTH + 10));
      n.target.set(below ? 0 : endX * 1.08 / width - 1, below ? 1 - (bottom + top) / height : .01, ratio);
    }
    const scale = n.target.z * camera.top * 2 / height;
    const center = new T.Vector3(n.target.x, n.target.y, 0).unproject(camera);
    center.addScaledVector(camera.getWorldDirection(new T.Vector3()), -900);
    const g = n.group;
    g.position.lerp(center, turn);
    g.position.y += Math.sin(turn * Math.PI) * 35;
    g.scale.setScalar(T.MathUtils.lerp(1, scale, turn));
    const rotation = camera.quaternion.clone().multiply(new T.Quaternion().setFromEuler(
      new T.Euler(-.055 - tilt.y * .04, Math.PI / 2 - .16 + tilt.x * .05, -.025),
    ));
    g.quaternion.slerp(rotation, turn);
    if (n.id === selected && turn > .87) {
      const p = g.localToWorld(new T.Vector3(-n.book.widthUnits/2, 0, DEPTH/2)).project(camera);
      const x = (p.x + 1) * width / 2, y = (1 - p.y) * height / 2;
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', String(y));
      line.setAttribute('d', `M${x} ${y} L${endX - 22} ${endY} H${endX}`);
      leader.style.visibility = !below && endX > x + 24 ? 'visible' : 'hidden';
    }
  }

  // 正交镜头下封面是平行四边形。按书本实际姿态投影画心的三个角，
  // 让原生图片跟随封面旋转，HTTPS 图源无需为 WebGL 额外开放跨域读取。
  function showJacket(n: Volume, pull: number) {
    if (!jacket || !n.artwork || !pull) return false;
    const area = printArea(n.book.height);
    const w = area.width * 4, h = area.height * 4;
    if (jacket.dataset.for !== n.id) {
      jacket.dataset.for = n.id;
      jacket.src = previewSrc(n.artwork.src);
      jacket.style.width = w + 'px';
      jacket.style.height = h + 'px';
      fitCover(jacket, n.artwork);
    }
    if (!jacket.complete || !jacket.naturalWidth) return false;
    const opacity = jacketOpacity(pull, n.group.quaternion, camera.quaternion);
    if (!opacity) return false;
    jacket.style.opacity = String(opacity);
    function pointOnCover(u: number, v: number) {
      const p = new T.Vector3(-n.book.widthUnits / 2, n.book.height / 2 - v, u - DEPTH / 2);
      n.group.localToWorld(p).project(camera);
      return new T.Vector2((1 + p.x) * width / 2, (1 - p.y) * height / 2);
    }
    const origin = pointOnCover(area.left, area.top);
    const dx = pointOnCover(area.left + area.width, area.top).sub(origin).divideScalar(w);
    const dy = pointOnCover(area.left, area.top + area.height).sub(origin).divideScalar(h);
    jacket.style.transform = `matrix(${dx.x},${dx.y},${dy.x},${dy.y},${origin.x},${origin.y})`;
    return true;
  }

  function render(now: number) {
    raf = 0;
    const dt = Math.max(.001, Math.min(.055, (now - last) / 1000));
    last = now;
    const ease = 1 - Math.exp(-dt * 17);
    tilt.lerp(pointer, ease);
    if (tilt.distanceTo(pointer) > .001 && selected) request();
    placeCamera(camera, width, height, center.span, center.cx, center.cy, center.zoom, !reader);
    updateRows(center.row);
    const nodes = visible.flatMap(row => row.nodes);
    // 上一本书先转正并退回，下一本才会离架。
    const busy = !reduced.matches && nodes.some(n => n.id !== selected && n.t > 0);
    const moving = nodes.find(n => n.t > 0);
    let jacketVisible = false;
    let reading = false;
    let inspection = 0;
    for (const n of nodes) {
      const active = n.id === selected && !busy;
      const target = active ? 1 : 0;
      const hover = !selected && hovered === n.id && n.t === 0 && !reduced.matches ? 1 : marked === n.id ? .68 : 0;
      if (!active) n.hover += (hover - n.hover) * ease;
      if (!active && Math.abs(n.hover - hover) > .001) request();
      if (active && n.t === 0 && !reduced.matches) {
        for (const other of nodes) {
          if (other.index === n.index && other !== n) other.wave = -other.base.distanceTo(n.base) / 1100;
        }
      }
      if (n.t !== target) {
        // 连续抽取时让上一本快速归位，沿原曲线反向运动，始终只有一本离架。
        const duration = active ? .68 : selected ? .29 : .52;
        n.t = reduced.matches ? target : T.MathUtils.clamp(n.t + (active ? dt : -dt) / duration, 0, 1);
        request();
      }
      let wave = 0;
      if (n.wave < WAVE_TIME) {
        n.wave += dt;
        request();
        wave = 8 * Math.sin(Math.PI * T.MathUtils.clamp(n.wave / WAVE_TIME, 0, 1));
      }
      const { pull, turn } = motion(n.t);
      if (pull === 1) n.hover = 0;
      const g = n.group;
      g.position.copy(n.base);
      g.position.z += pull * 245 + (1 - pull) * (n.hover * 27 + wave);
      g.rotation.set(0, 0, n.angle);
      g.scale.setScalar(1);
      const neighbor = moving && moving !== n && moving.index === n.index
        ? Math.max(0, 1 - Math.abs(moving.base.x - n.base.x) / (n.book.width * 2.2)) * motion(moving.t).pull : 0;
      n.shadow.position.z = n.base.z + (g.position.z - n.base.z) * .35;
      n.shadow.scale.x = 1 + neighbor * .16;
      n.shadow.material.opacity = (1 - pull) * (.14 + neighbor * .075 + n.hover * .025);
      if (turn > 0) inspect(n, turn);
      // 先抽书再显示旁注，避免右侧书脊还未转向读者就被卡片遮住。
      if (active && turn > .13) reading = true;
      const printed = showJacket(n, pull);
      // 有自选封面时先保留装帧线，只有加载失败才退回山水图。
      const useFrame = !!(n.artwork && jacket && (!jacket.complete || jacket.naturalWidth));
      const percent = records.get(n.id)?.percent ?? 0;
      n.cover(pull, marked === n.id || percent > 0 && percent < 100, useFrame, percent === 100,
        saved.has(n.id), revised.has(n.id));
      jacketVisible ||= printed;
      inspection = Math.max(inspection, turn);
    }
    if (jacket) jacket.hidden = !jacketVisible;
    reader?.hud.toggleAttribute('data-reading', reading);
    for (const row of visible) {
      for (const { art, index } of row.drawings) {
        for (const outline of art.contours) outline(camera.position);
        const base = index === -1 ? .22 : index === -2 ? .48 : .55 * smooth(Math.hypot(
          (bays[index].cx - center.cx) * 2 / (bays[index].w + center.span), bays[index].row - center.row,
        ));
        const inHand = art.group.userData.book && art.group.position.z > 0;
        const highlight = !selected && hovered !== null && art.group.userData.book === hovered;
        art.dim(inHand || highlight ? 0 : base + (1 - base) * inspection * .77, highlight);
      }
    }
    renderer.render(world, camera);
    // 只在指针或镜头移动后重新拾取。悬停时书会向外探出，不能让它自身的移动反复触发移入移出。
    if (hitDirty) {
      const returning = !selected && nodes.some(n => n.t > 0);
      aimed = inside && !selected && !returning ? pick() : null;
      hitDirty = returning;
      const id = aimed?.book ?? null;
      canvas.style.cursor = id || (aimed && aimed.index !== focused) ? 'pointer' : selected ? 'zoom-out' : '';
      if (id !== hovered) {
        hovered = id;
        request();
      }
      reader?.onHover(id, (pointer.x + 1) * width / 2, (1 - pointer.y) * height / 2);
    }
  }
  return {
    canvas,
    available() {
      return !disposed && !renderer.getContext().isContextLost();
    },
    // 页面切走后保留一个有限期的绘制上下文，断开所有旧 DOM 和动画。
    suspend() {
      suspended = true;
      cancelAnimationFrame(raf);
      raf = last = 0;
      observer.disconnect();
      bindReader();
      canvas.remove();
      inside = false;
      hovered = selected = aimed = null;
      pointer.set(0, 0);
      tilt.set(0, 0);
      records = new Map();
      saved = new Set();
      revised = new Set();
      for (const layer of rows.values()) for (const n of layer.nodes) {
        n.t = n.hover = 0;
        n.wave = WAVE_TIME;
      }
    },
    resume(next: Reader) {
      suspended = false;
      bindReader(next);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      refreshPalette();
    },
    // 让路由截取的第一帧就包含正确的投影，避免先截到空画布。
    paint() {
      cancelAnimationFrame(raf);
      render(performance.now());
      if (renderer.getContext().isContextLost()) throw new Error('WebGL context lost');
    },
    resize(economy = lowPower) {
      lowPower = economy;
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      const ratio = scenePixelRatio(w, h, devicePixelRatio, lowPower);
      if (w === width && h === height && renderer.getPixelRatio() === ratio) return;
      width = w;
      height = h;
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      refreshPointer();
    },
    move(value: ShelfCamera, index: number, resetBooks = false, targetRow?: number) {
      destination = targetRow;
      if (resetBooks) {
        for (const row of rows.values()) for (const n of row.nodes) {
          if (n.id !== selected) n.t = n.hover = 0;
        }
      }
      center = value;
      focused = index;
      refreshPointer();
    },
    select(id: string | null) {
      selected = id;
      if (reader) {
        reader.leader.style.visibility = 'hidden';
        reader.hud.removeAttribute('data-reading');
      }
      refreshPointer();
    },
    reading(value: typeof records, later: ReadonlySet<string>, changes: ReadonlySet<string>) {
      records = value;
      saved = later;
      revised = changes;
      request();
    },
    preview(id: string, updated?: SceneModel) {
      if (updated) {
        clearRows();
        model = updated;
        bays = updated.bays;
        center = cameraOnPath(bays, 0);
        indexScenery();
        hovered = null;
      }
      marked = id;
      refreshPointer();
    },
    hit(e: MouseEvent) {
      const x = pointer.x, y = pointer.y;
      point(e);
      if (inside && !hitDirty && aimed && pointer.x === x && pointer.y === y) return aimed;
      return pick();
    },
    dispose(releaseContext = false) {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      bindReader();
      canvas.removeEventListener('pointermove', movePointer);
      canvas.removeEventListener('pointerleave', leave);
      clearRows();
      // 同一 canvas 再次开启立体视图时会复用 WebGL 上下文。
      renderer.resetState();
      renderer.dispose();
      if (releaseContext && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
    },
  };
}
