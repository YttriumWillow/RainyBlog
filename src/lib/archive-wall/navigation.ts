import { cameraCenterAt, TIER_HEIGHT, type BayLayout } from './path';

export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/** 书格按阅读顺序存放。方向键和拖动按物理行列找邻居，不能直接给序号加减一。 */
export function adjacentBay(bays: BayLayout[], index: number, direction: Arrow) {
  const here = bays[index];
  const lateral = direction === 'ArrowLeft' || direction === 'ArrowRight';
  const step = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1;
  const row = here.row + (lateral ? 0 : step);
  const col = here.col + (lateral ? step : 0);
  const first = bays[2 * row], second = bays[2 * row + 1];
  if (first?.col === col) return first.index;
  if (second?.col === col) return second.index;
  // 最后一层只有一格时，从上面任一列都能抵达。
  if (!lateral && first && !second) return first.index;
  return index;
}

export interface ShelfCamera {
  cx: number;
  cy: number;
  row: number;
  span: number;
  zoom: number;
}

/** 拖动可以在直线定位的半途接手，按当前层实际的隔板位置判断抓到哪一格。 */
export function bayUnderCamera(bays: BayLayout[], camera: ShelfCamera) {
  const i = Math.round(camera.row) * 2;
  const first = bays[i], second = bays[i + 1];
  if (!second) return first.index;
  const left = first.col === 0 ? first : second;
  const right = first.col === 1 ? first : second;
  return camera.cx < right.x ? left.index : right.index;
}

/** 正视画面多保留上下各一层，宽高比改变或越层飞行时按当前镜头重新取景。 */
export function flatWindow(centerY: number, screenHeight: number, scale: number) {
  const half = screenHeight / (2 * scale);
  return { first: Math.floor((centerY - half) / TIER_HEIGHT) - 1, last: Math.floor((centerY + half) / TIER_HEIGHT) + 1 };
}

/** 滚轮的连续进度只在这里换算。定向移动不对格子序号插值。 */
export function cameraOnPath(bays: BayLayout[], progress: number): ShelfCamera {
  const { cx, cy, row } = cameraCenterAt(progress, bays);
  const i = Math.floor(progress), t = progress - i;
  const span = bays[i].w + (bays[Math.ceil(progress)].w - bays[i].w) * t * t * (3 - 2 * t);
  return { cx, cy, row, span, zoom: Math.cos(progress * Math.PI) ** 2 };
}

/** 两个视角共用真实的书格中心。横纵轴使用完全相同的进度，包括错缝层板。 */
export function betweenCameras(from: ShelfCamera, to: ShelfCamera, t: number): ShelfCamera {
  const mix = (a: number, b: number) => a + (b - a) * t;
  return {
    cx: mix(from.cx, to.cx), cy: mix(from.cy, to.cy), row: mix(from.row, to.row),
    span: mix(from.span, to.span), zoom: mix(from.zoom, to.zoom),
  };
}

export function travelDuration(from: ShelfCamera, to: ShelfCamera) {
  const distance = Math.hypot((to.cx - from.cx) / from.span, (to.cy - from.cy) / TIER_HEIGHT);
  if (distance < .001 && Math.abs(from.zoom - to.zoom) < .001) return 0;
  return Math.round(Math.min(560, 150 + 175 * Math.sqrt(distance)));
}

/** 小幅移动可取消，短促的甩动用更低的门槛。 */
export function dragStep(dx: number, dy: number, span: number, elapsed: number) {
  const horizontal = Math.abs(dx) > Math.abs(dy);
  const delta = horizontal ? dx : dy;
  const distance = Math.abs(delta);
  const direction: Arrow = horizontal
    ? delta > 0 ? 'ArrowRight' : 'ArrowLeft'
    : delta > 0 ? 'ArrowDown' : 'ArrowUp';
  return {
    direction,
    fraction: Math.min(1, distance / span),
    commit: distance >= Math.min(76, span * .21) || (distance >= 22 && distance / Math.max(1, elapsed) >= .42),
  };
}
