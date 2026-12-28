import { buildDecor } from '../shelf/decor';
import { mulberry32 } from '../shelf/random';
import type { SceneryCell } from './path';

const sketches = ['stack', 'globe', 'clock', 'frame', 'lamp'] as const;
export const SKETCH_SCALE = 17;

/** 空格陈设在两种投影下共用同一个中心点、形状和随机种子。 */
export function scenerySketch(cell: SceneryCell) {
  const { row, col, x, w, cx } = cell;
  if (x + w < -820 || x > 2260) return;
  const seed = (row * 7 + col * 7 + 901) % 19;
  if (row < 0 && col !== 0) return;
  if (row >= 0 && seed % 4 === 1 && col !== -1) return;
  const kind = row < 0 ? 'stack' : sketches[seed % sketches.length];
  const dx = col < 0 ? .26 : col > 1 ? -.24 : -.07;
  return { kind, seed, center: cx + dx * w };
}

export function sketchParts(kind: Exclude<(typeof sketches)[number], 'lamp'>, seed: number) {
  return buildDecor(kind, { x: -5, y: 0, w: 10, h: 12, z: 0, rng: mulberry32(seed) });
}
