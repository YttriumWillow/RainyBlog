/**
 * 2D 回退视图：把书架模型画成正视线稿（SVG）。
 * 纯正投影（丢掉 z），所以它和 3D 视图是同一份数据的另一种看法。
 */
import type { BoardModel, BookModel, DecorPart, ShelfModel, Vec3 } from './types';
import { fitTitle, hasCJK, spineFontSize, toVertical } from './text';

export interface ShelfBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

const MARGIN = 2;

export function shelfBounds(model: ShelfModel): ShelfBounds {
  return {
    // 回退视图只画放文章的那一段，两侧的空架子不画
    minX: model.contentMinX - MARGIN,
    minY: model.minY - MARGIN,
    width: model.contentMaxX - model.contentMinX + MARGIN * 2,
    height: model.height + MARGIN * 2,
  };
}

const f = (n: number) => String(Math.round(n * 100) / 100);

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 书脊上的标题：中日韩文字逐字竖排，拉丁文字整体顺时针转 90°。 */
function spineText(b: BookModel): string {
  const long = b.kind === 'flat' ? b.w : b.h;
  const short = b.kind === 'flat' ? b.h : b.w;
  const fs = spineFontSize(short);
  if (fs <= 0) return '';

  const cjk = hasCJK(b.title);
  const title = fitTitle(b.title, long - 1.8, fs, cjk);
  if (!title) return '';
  const cls = 'shelf-book__title';
  const size = `font-size="${f(fs)}"`;

  if (b.kind === 'flat') return `<text class="${cls}" ${size}>${esc(title)}</text>`;

  if (cjk) {
    const chars = [...toVertical(title)];
    const step = fs * 1.08;
    const y0 = -((chars.length - 1) * step) / 2;
    const tspans = chars
      .map((ch, i) => `<tspan x="0" y="${f(y0 + i * step)}">${esc(ch)}</tspan>`)
      .join('');
    return `<text class="${cls}" ${size}>${tspans}</text>`;
  }

  return `<text class="${cls}" ${size} transform="rotate(90)">${esc(title)}</text>`;
}

function bookSvg(b: BookModel): string {
  const deg = (-b.rotZ * 180) / Math.PI;
  const tf = `translate(${f(b.x)} ${f(-b.y)})${deg ? ` rotate(${f(deg)})` : ''}`;
  const hw = b.w / 2;
  const hh = b.h / 2;
  const parts = [
    `<rect class="shelf-book__body" x="${f(-hw)}" y="${f(-hh)}" width="${f(b.w)}" height="${f(b.h)}"/>`,
  ];

  if (b.band) {
    if (b.kind === 'flat') {
      const o = Math.min(0.9, b.w * 0.1);
      parts.push(
        `<path class="shelf-book__band" d="M${f(-hw + o)} ${f(-hh)}V${f(hh)}M${f(hw - o)} ${f(-hh)}V${f(hh)}"/>`,
      );
    } else {
      const o = Math.min(0.9, b.h * 0.06);
      parts.push(
        `<path class="shelf-book__band" d="M${f(-hw)} ${f(-hh + o)}H${f(hw)}M${f(-hw)} ${f(hh - o)}H${f(hw)}"/>`,
      );
    }
  }

  const text = spineText(b);
  if (text) parts.push(text);

  return (
    `<a class="shelf-book" href="${esc(b.url)}" data-book="${esc(b.id)}"` +
    ` aria-label="${esc(b.title)}（${esc(b.category)}）">` +
    `<g transform="${tf}">${parts.join('')}</g></a>`
  );
}

const polyPath = (points: Vec3[], closed = false) =>
  'M' + points.map(([x, y]) => `${f(x)} ${f(-y)}`).join('L') + (closed ? 'Z' : '');

function decorSvg(part: DecorPart): string {
  switch (part.kind) {
    case 'box': {
      const deg = (-part.rotZ * 180) / Math.PI;
      return (
        `<rect class="shelf-decor shelf-decor--solid" x="${f(-part.w / 2)}" y="${f(-part.h / 2)}"` +
        ` width="${f(part.w)}" height="${f(part.h)}"` +
        ` transform="translate(${f(part.cx)} ${f(-part.cy)}) rotate(${f(deg)})"/>`
      );
    }
    case 'frustum': {
      const { cx, y0, rTop, rBot, h } = part;
      const y1 = y0 + h;
      return (
        `<path class="shelf-decor shelf-decor--solid" d="M${f(cx - rBot)} ${f(-y0)}` +
        `L${f(cx + rBot)} ${f(-y0)}L${f(cx + rTop)} ${f(-y1)}L${f(cx - rTop)} ${f(-y1)}Z"/>`
      );
    }
    case 'plane':
      return `<path class="shelf-decor shelf-decor--solid" d="${polyPath(part.points, true)}"/>`;
    case 'lines':
      return part.lines
        .map((l) => `<path class="shelf-decor" d="${polyPath(l.points, l.closed)}"/>`)
        .join('');
    case 'radial':
      // 2D 是正视图：贴在圆柱侧面的线正好伸向正右方
      return part.lines
        .map(
          (l) =>
            `<path class="shelf-decor" d="${polyPath(
              l.points.map(([d, y]): Vec3 => [part.cx + d, y, 0]),
              l.closed,
            )}"/>`,
        )
        .join('');
  }
}

function boardSvg(b: BoardModel, minX: number, maxX: number): string {
  // 回退视图只画内容区：横隔板两端裁掉，不露出伸向空架子的部分
  if (b.rotZ === 0 && b.w > b.h) {
    const x0 = Math.max(b.x - b.w / 2, minX);
    const x1 = Math.min(b.x + b.w / 2, maxX);
    if (x1 - x0 < 0.5) return '';
    return (
      `<rect class="shelf-board shelf-board--${b.role}" x="${f(x0)}" y="${f(-(b.y + b.h / 2))}"` +
      ` width="${f(x1 - x0)}" height="${f(b.h)}"/>`
    );
  }
  const deg = (-b.rotZ * 180) / Math.PI;
  return (
    `<rect class="shelf-board shelf-board--${b.role}" x="${f(-b.w / 2)}" y="${f(-b.h / 2)}"` +
    ` width="${f(b.w)}" height="${f(b.h)}"` +
    ` transform="translate(${f(b.x)} ${f(-b.y)}) rotate(${f(deg)})"/>`
  );
}

export function renderShelfSvg(model: ShelfModel): string {
  const b = shelfBounds(model);
  const viewBox = `${f(b.minX)} ${f(-(b.minY + b.height))} ${f(b.width)} ${f(b.height)}`;
  const boards = model.boards.map((b) => boardSvg(b, model.contentMinX, model.contentMaxX)).join('');
  const inContent = (x: number, w: number) =>
    x < model.contentMaxX && x + w > model.contentMinX;
  const decor = model.compartments
    .filter((c) => inContent(c.x, c.w))
    .flatMap((c) => c.decor.flatMap((d) => d.parts))
    .map(decorSvg)
    .join('');
  const books = model.compartments
    .filter((c) => inContent(c.x, c.w))
    .flatMap((c) => c.books)
    .map(bookSvg)
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="group"` +
    ` aria-label="书架，共 ${model.total} 本书">` +
    `<g class="shelf__boards">${boards}</g>` +
    `<g class="shelf__decor">${decor}</g>` +
    `<g class="shelf__books">${books}</g>` +
    `</svg>`
  );
}
