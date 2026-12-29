import { DECOR_META, TILT_DEGREES, type BookTilt, type DecorKind, type DecorPosition } from './display';

export const TIER_HEIGHT = 340;
export const BOARD_THICKNESS = 14;
export const BOOK_GAP = 1.5;
export const DECOR_GAP = 40;
export const BAY_PADDING_X = 84;
export const MIN_BAY_WIDTH = 620;
export const MIN_DIVIDER_GAP = 56;
export const TIER_PHASE_OFFSETS = [0, 260, -180, 210, -230] as const;

// Bays are stored in reading order. At each fold the two endpoints share a column.
export function position(index: number) {
  const row = Math.floor(index / 2);
  const col = row % 2 ? 1 - (index % 2) : index % 2;
  return { row, col };
}

export function cameraAt(progress: number) {
  const i = Math.floor(progress);
  const from = position(i);
  const to = position(i + 1);
  const t = progress - i;
  const mix = t * t * (3 - 2 * t);
  return {
    col: from.col + (to.col - from.col) * mix,
    row: from.row + (to.row - from.row) * mix,
  };
}

// Balance the last pair of bays so that e.g. six articles become 3 + 3.
export function splitBays<T>(books: T[], capacity = 5) {
  const count = Math.ceil(books.length / capacity);
  return Array.from({ length: count }, (_, i) =>
    books.slice(Math.ceil((i * books.length) / count), Math.ceil(((i + 1) * books.length) / count)),
  );
}

export interface BookGeometryInput {
  widthUnits: number;
  heightPct: number;
  tilt: BookTilt;
}

export interface DecorGeometryInput {
  kind: DecorKind;
  position: DecorPosition;
}

export interface BayGeometryInput {
  bayKey: string;
  books: BookGeometryInput[];
  decors: DecorGeometryInput[];
}

export interface BayLayout {
  index: number;
  bayKey: string;
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface SceneryCell {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

const INNER_HEIGHT = TIER_HEIGHT - BOARD_THICKNESS;
const BOOKEND_WIDTH = 14;

function footprint(book: BookGeometryInput) {
  const angle = TILT_DEGREES[book.tilt];
  const radians = Math.abs(angle) * Math.PI / 180;
  const height = INNER_HEIGHT * book.heightPct / 100;
  const swing = height * Math.sin(radians);
  const span = book.widthUnits * Math.cos(radians);
  return {
    height, angle, swing, span,
    width: span + swing,
    contactHeight: height * Math.cos(radians),
  };
}

// Relative to the unrotated box with its lowest corner fixed to the beam.
export function computeBookClearance(book: BookGeometryInput) {
  const extra = footprint(book).width - book.widthUnits;
  return { left: book.tilt === 'left' ? extra : 0, right: book.tilt === 'right' ? extra : 0 };
}

export interface Fitting {
  x: number;
  width: number;
  height: number;
  bottom: number;
}

/** Beam-local coordinates. A rotated rectangle touches the floor at exactly one
 * corner. Its opposite horizontal extreme is h*cos(angle) above that corner. */
export function layoutBayItems(books: BookGeometryInput[], decors: DecorGeometryInput[] = [], bayWidth?: number) {
  const shapes = books.map(footprint);
  const ends: Fitting[] = [];
  const ornaments: (Fitting & DecorGeometryInput)[] = [];
  const left = decors.filter(d => d.position === 'left');
  const right = decors.filter(d => d.position === 'right');
  const leftWall = !left.length && books[0]?.tilt === 'left';
  const rightWall = !right.length && !leftWall && books.at(-1)?.tilt === 'right';
  let x = 0;

  function addDecor(decor: DecorGeometryInput) {
    const { width, height } = DECOR_META[decor.kind];
    ornaments.push({ ...decor, x, width, height, bottom: 0 });
    x += width + DECOR_GAP;
  }
  function supports(index: number, contact: number) {
    return books[index]?.tilt === 'none' && shapes[index].height >= contact;
  }

  function support(index: number, contact: number) {
    if (supports(index, contact)) return;
    // A single frame supports the end of a run, or both opposing runs.
    ends.push({ x, width: BOOKEND_WIDTH, height: contact + 5, bottom: 0 });
    x += BOOKEND_WIDTH;
  }

  left.forEach(addDecor);

  const volumes = books.map(({ tilt, widthUnits }, i) => {
    const shape = shapes[i];
    const previous = books[i - 1];
    if (previous?.tilt === tilt && (tilt === 'left' || tilt === 'right')) {
      // 同倾角的两本书沿长边相贴。扣掉斜书的水平探出量，再补上靠背那本书
      // 在同一高度的截宽与底边水平投影之差。左倾时把两本书的角色对调。
      const leaning = tilt === 'right' ? i - 1 : i;
      const neighbor = tilt === 'right' ? i : i - 1;
      const crossSection = books[neighbor].widthUnits / Math.cos(shape.angle * Math.PI / 180);
      x += crossSection - shapes[neighbor].span - shapes[leaning].swing;
    } else if (tilt === 'left' && !(i === 0 && leftWall)) {
      if (books[i - 1]?.tilt === 'right') {
        // Opposing leans can share the two faces of the same bookend.
        const end = ends[ends.length - 1];
        end.height = Math.max(end.height, shape.contactHeight + 5);
      } else support(i - 1, shape.contactHeight);
    } else if (previous && previous.tilt !== 'right') x += BOOK_GAP;
    const volume = {
      ...shape, widthUnits, x, tilt, bottom: 0,
      // CSS rotates around bottom-left for a left lean, bottom-right for a right lean.
      left: x + (tilt === 'left' ? shape.swing : tilt === 'right' ? shape.span - widthUnits : 0),
    };
    x += shape.width;
    if (tilt === 'right' && books[i + 1]?.tilt !== 'right' && !(i === books.length - 1 && rightWall)) {
      support(i + 1, shape.contactHeight);
    }
    return volume;
  });
  const stackEnd = x;
  right.forEach(addDecor);
  const width = Math.max(bayWidth ?? MIN_BAY_WIDTH, Math.ceil(x + 2 * BAY_PADDING_X + BOARD_THICKNESS));
  const spare = width - BOARD_THICKNESS - x;
  // 给靠墙的书保留支点。左右有摆件时把剩余空间分给两端和书与摆件之间。
  const shift = leftWall ? 0 : rightWall ? spare : left.length || right.length ? spare * 0.48 : 0;
  for (const book of volumes) {
    book.left += shift;
    book.x += shift;
  }
  for (const end of ends) end.x += shift;
  for (const item of ornaments) {
    if (item.x >= stackEnd) item.x += spare + DECOR_GAP - (spare - shift) * 0.49;
    else item.x += shift * 0.65;
  }
  return { width, books: volumes, decors: ornaments, bookends: ends };
}

export function computeBayWidth(books: BookGeometryInput[], decors: DecorGeometryInput[] = []) {
  return layoutBayItems(books, decors).width;
}

function hasAlignedDivider(dividers: number[], prevDividers: number[]): boolean {
  return dividers.some((d) => prevDividers.some((p) => Math.abs(d - p) < MIN_DIVIDER_GAP));
}

function resolveTierOffset(
  baseOffset: number,
  widths: number[],
  prevDividers: number[],
): { offset: number; dividers: number[] } {
  const buildDividers = (offset: number) => {
    const pts = [offset];
    let acc = offset;
    for (const w of widths) {
      acc += w;
      pts.push(acc);
    }
    return pts;
  };

  if (prevDividers.length === 0) {
    return { offset: baseOffset, dividers: buildDividers(baseOffset) };
  }

  // A forbidden offset interval surrounds every possible divider coincidence.
  // If the preferred offset lies inside one, the nearest legal point is an endpoint.
  const edges = buildDividers(0).flatMap(d => prevDividers.flatMap(p => [
    p - d - MIN_DIVIDER_GAP, p - d + MIN_DIVIDER_GAP,
  ]));
  const candidates = [baseOffset, ...edges].sort((a, b) => Math.abs(a - baseOffset) - Math.abs(b - baseOffset));
  const offset = candidates.find(x => !hasAlignedDivider(buildDividers(x), prevDividers))!;
  return { offset, dividers: buildDividers(offset) };
}

const SCENERY_WIDTHS = [620, 660, 640, 680] as const;

/**
 * 为所有真实书格与周围装饰格计算错缝、自适应宽度的平面几何坐标。
 */
export function layoutShelfBays(bayInputs: (BayGeometryInput | { bayKey: string; width: number })[]): {
  bays: BayLayout[];
  scenery: SceneryCell[];
  tierOffsets: number[];
  widestBayW: number;
} {
  if (bayInputs.length === 0) {
    return { bays: [], scenery: [], tierOffsets: [], widestBayW: MIN_BAY_WIDTH };
  }

  const tiers = Math.ceil(bayInputs.length / 2);
  const widths = bayInputs.map((b) => 'width' in b ? b.width : computeBayWidth(b.books, b.decors));
  const bays: BayLayout[] = Array.from({ length: bayInputs.length });
  const tierOffsets: number[] = [];
  const tierBounds: Array<{ startX: number; endX: number; dividers: number[] }> = [];

  let prevDividers: number[] = [];

  for (let row = 0; row < tiers; row++) {
    const indicesInRow: number[] = [];
    for (let i = row * 2; i < Math.min(bayInputs.length, (row + 1) * 2); i++) {
      indicesInRow.push(i);
    }
    // 按视觉从左到右（col 0 -> col 1）排序
    const ordered = [...indicesInRow].sort((a, b) => position(a).col - position(b).col);
    const hasLeadingScenerySpacer = ordered.length === 1 && position(ordered[0]).col === 1;
    const spacerW = hasLeadingScenerySpacer ? 620 : 0;
    const slotWidths = [
      ...(hasLeadingScenerySpacer ? [spacerW] : []),
      ...ordered.map((idx) => widths[idx]),
    ];

    const baseOffset = TIER_PHASE_OFFSETS[row % TIER_PHASE_OFFSETS.length];
    const { offset, dividers } = resolveTierOffset(baseOffset, slotWidths, prevDividers);
    tierOffsets.push(offset);

    let cursorX = offset + spacerW;
    for (const idx of ordered) {
      const { col } = position(idx);
      const w = widths[idx];
      const y = row * TIER_HEIGHT;
      bays[idx] = {
        index: idx,
        bayKey: bayInputs[idx].bayKey,
        row,
        col,
        x: cursorX,
        y,
        w,
        h: TIER_HEIGHT,
        cx: cursorX + w / 2,
        cy: y + TIER_HEIGHT / 2,
      };
      cursorX += w;
    }

    tierBounds.push({ startX: offset, endX: cursorX, dividers });
    prevDividers = dividers;
  }

  // 生成左右与上下错缝的装饰空格（保证背景横梁连续、景深层次自然）
  const scenery: SceneryCell[] = [];
  const allLeft = Math.min(...tierBounds.map((t) => t.startX)) - 1200;
  const allRight = Math.max(...tierBounds.map((t) => t.endX)) + 1200;

  for (let row = -1; row <= tiers; row++) {
    const y = row * TIER_HEIGHT;
    if (row >= 0 && row < tiers) {
      const bound = tierBounds[row];
      // 若本行是奇数行单格（右格），补足左侧紧邻的装饰空格
      const ordered = [row * 2, row * 2 + 1]
        .filter((i) => i < bayInputs.length)
        .sort((a, b) => position(a).col - position(b).col);
      if (ordered.length === 1 && position(ordered[0]).col === 1) {
        const w = 620;
        scenery.push({
          row,
          col: 0,
          x: bound.startX,
          y,
          w,
          h: TIER_HEIGHT,
          cx: bound.startX + w / 2,
          cy: y + TIER_HEIGHT / 2,
        });
      }

      // 左侧延伸空格
      let leftCursor = bound.startX;
      let leftStep = 0;
      while (leftCursor > allLeft) {
        const w = SCENERY_WIDTHS[(row + leftStep + 4) % SCENERY_WIDTHS.length];
        leftCursor -= w;
        leftStep++;
        scenery.push({
          row,
          col: -leftStep,
          x: leftCursor,
          y,
          w,
          h: TIER_HEIGHT,
          cx: leftCursor + w / 2,
          cy: y + TIER_HEIGHT / 2,
        });
      }

      // 右侧延伸空格
      let rightCursor = bound.endX;
      let rightStep = 0;
      while (rightCursor < allRight) {
        const w = SCENERY_WIDTHS[(row + rightStep + 1) % SCENERY_WIDTHS.length];
        scenery.push({
          row,
          col: 2 + rightStep,
          x: rightCursor,
          y,
          w,
          h: TIER_HEIGHT,
          cx: rightCursor + w / 2,
          cy: y + TIER_HEIGHT / 2,
        });
        rightCursor += w;
        rightStep++;
      }
    } else {
      // 最顶行 (-1) 与最底行 (tiers) 也带错缝相位偏移
      const rowOffset = row < 0 ? 110 : -120;
      let cursor = allLeft + rowOffset;
      let step = 0;
      while (cursor < allRight) {
        const w = SCENERY_WIDTHS[(Math.abs(row) + step + 2) % SCENERY_WIDTHS.length];
        scenery.push({
          row,
          col: step - 2,
          x: cursor,
          y,
          w,
          h: TIER_HEIGHT,
          cx: cursor + w / 2,
          cy: y + TIER_HEIGHT / 2,
        });
        cursor += w;
        step++;
      }
    }
  }

  return {
    bays,
    scenery,
    tierOffsets,
    widestBayW: Math.max(MIN_BAY_WIDTH, ...widths),
  };
}

/**
 * 依据各书格的动态几何中心，计算蛇形滚轮在任意 progress 处的相机坐标 (cx, cy)。
 */
export function cameraCenterAt(progress: number, bays: BayLayout[]) {
  if (bays.length === 0) {
    return { cx: 0, cy: 0, row: 0, col: 0 };
  }
  const maxIndex = bays.length - 1;
  const clamped = Math.max(0, Math.min(maxIndex, progress));
  const i = Math.min(maxIndex, Math.floor(clamped));
  const j = Math.min(maxIndex, i + 1);
  const from = bays[i];
  const to = bays[j];
  const t = clamped - i;
  const mix = t * t * (3 - 2 * t);
  return {
    cx: from.cx + (to.cx - from.cx) * mix,
    cy: from.cy + (to.cy - from.cy) * mix,
    row: from.row + (to.row - from.row) * mix,
    col: from.col + (to.col - from.col) * mix,
  };
}

export function spring(x: number, v: number, target: number, dt: number) {
  // 临界阻尼的解析解，帧率变化时仍沿同一条蛇形路径运动。
  const k = 16,
    e = Math.exp(-k * dt),
    a = v + k * (x - target);
  return { x: target + (x - target + a * dt) * e, v: (v - k * a * dt) * e };
}
