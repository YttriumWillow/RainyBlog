import { seriesCurve, type SeriesNumber } from '../series';
import { hashString } from '../shelf/random';
import { toVertical } from '../shelf/text';

const serif = '"Rainy Han Serif","Source Han Serif SC","Noto Serif SC","Songti SC","STSong",SimSun,"Times New Roman",serif';
const latin = /^[\x21-\x7e]+$/;

/** 只请求实际用到的字形。已就绪时不用再给 Canvas 重印一遍文字。 */
export function loadSpineFont(titles: string[]) {
  try {
    const face = '600 18px "Rainy Han Serif"';
    const text = titles.join('');
    if (text && document.fonts && !document.fonts.check(face, text)) {
      return document.fonts.load(face, text).then(() => true, () => false);
    }
  } catch {
    // 离线或字体加载失败时继续使用系统宋体。
  }
}

/** 西文单词整体顺时针转 90°，中文按字排，避免拆开型号、单词和题号。 */
export function runs(text: string): string[] {
  return text.trim().match(/[\x21-\x7e]+|\s+|./gu) ?? [];
}

// 用同一套断行在服务端生成正视书脊、在浏览器绘制立体书脊。
function lengthOf(word: string) {
  return latin.test(word) ? word.length * .56 + .22 : word.trim() ? 1.07 : .28;
}

export function titleColumns(title: string, max: number) {
  const parts = runs(title);
  const length = parts.reduce((sum, word) => sum + lengthOf(word), 0);
  if (length <= max || parts.length < 2) return [title];
  let left = 0, best = Infinity, cut = 0;
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i-1], next = parts[i];
    left += lengthOf(prev);
    if (/^[，。！？：、》）」』]/.test(next) || /[《（「『]$/.test(prev)) continue;
    // 优先在主副标题之间断行，其次取两栏长度最接近的词界。
    const score = Math.abs(length / 2 - left) - (/[：？。！]$/.test(prev) ? 3 : prev.trim() ? 0 : .6);
    if (score < best) {
      cut = i;
      best = score;
    }
  }
  return cut ? [parts.slice(0, cut).join('').trim(), parts.slice(cut).join('').trim()] : [title];
}

export function spineType(title: string, width: number, height: number, band: boolean, flat: boolean, series = false) {
  const run = height * (series ? .696 : band ? .79 : .87);
  const columns = flat ? [title] : titleColumns(title, run / 14.5);
  const desired = columns.length > 1 ? Math.min(18, width * .372) : Math.min(22, width * .485);
  const longest = Math.max(1, ...columns.map(text => runs(text).reduce((sum, token) => sum + lengthOf(token), 0)));
  return { columns, run, font: Math.max(13.5, Math.min(desired, run / longest)) };
}

function printColumn(
  ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number,
  height: number, desired: number, min: number,
) {
  const parts = runs(text);
  ctx.font = `600 100px ${serif}`;
  const steps = parts.map((c) =>
    latin.test(c) ? ctx.measureText(c).width / 100 + 0.22 : c.trim() ? 1.07 : 0.28,
  );
  const units = steps.reduce((a, b) => a + b, 0);
  const font = Math.max(min, Math.min(desired, height / Math.max(1, units)));
  let extent = units * font;
  if (extent > height + 0.01) {
    while (steps.length && extent + font > height) {
      extent -= steps.pop()! * font;
      parts.pop();
    }
    if (!parts.length) {
      let name = text.slice(0, 24);
      while (name.length && ctx.measureText(name).width * font / 100 > height - font * 1.2) {
        name = name.slice(0, -1);
      }
      parts.push(name);
      steps.push(ctx.measureText(name).width / 100);
      extent = steps[0] * font;
    }
    parts.push('…');
    steps.push(1);
    extent += font;
  }
  ctx.font = `600 ${font}px ${serif}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  let y = cy - extent / 2;
  for (let i = 0; i < parts.length; i++) {
    const step = steps[i] * font;
    const item = parts[i];
    if (item.trim()) {
      ctx.save();
      ctx.translate(cx, y + step / 2);
      if (latin.test(item)) {
        ctx.rotate(Math.PI / 2);
        ctx.fillText(item, 0, font * 0.055);
      } else {
        ctx.fillText(toVertical(item), 0, font * 0.025);
      }
      ctx.restore();
    }
    y += step;
  }
}

/** 用透明的单色印版着墨，亮暗模式切换时只改材质颜色。 */
export function imprint(width: number, height: number, scale: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.fillStyle = ctx.strokeStyle = 'white';
  return { canvas, ctx };
}

export function spineInk(text: string, w: number, h: number, band: boolean, flat: boolean, diamond = false, series?: SeriesNumber, scale = 4) {
  const { ctx, canvas } = imprint(w, h, scale);
  const { columns, run, font } = spineType(text, w, h, band, flat, !!series);
  const center = series ? h * .46 : h / 2;
  if (flat) {
    ctx.save();
    ctx.translate(w/2, center);
    ctx.rotate(Math.PI/2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${font}px ${serif}`;
    const chars = [...text];
    if (ctx.measureText(text).width > run) {
      while (chars.length && ctx.measureText(chars.join('') + '…').width > run) chars.pop();
      chars.push('…');
    }
    ctx.fillText(chars.join(''), 0, 0);
    ctx.restore();
  } else {
    columns.forEach((part, i) => {
      const offset = ((columns.length - 1) / 2 - i) * (font * 1.16);
      printColumn(ctx, part, w/2 + offset, center, run, font, 13.5);
    });
  }
  if (band) {
    for (const y of series ? [h*.065] : [h * 0.065, h * 0.935]) {
      if (diamond) {
        ctx.save();
        ctx.translate(w/2, y);
        for (const sign of [-1,1]) ctx.fillRect(sign * 8, -.4, sign * (w/2 - 8), .8);
        ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-3.2,-3.2,6.4,6.4);
        ctx.fillRect(-1.1,-1.1,2.2,2.2);
        ctx.restore();
        continue;
      }
      ctx.fillRect(0, y - 2.1, w, 1.15);
      ctx.fillRect(0, y + 1, w, 0.65);
    }
  }
  if (series) {
    const num = String(series.number).padStart(2,'0');
    const [a,b,c,d] = seriesCurve(series.index).map(y => h*(.91+.005*y));
    ctx.save();
    ctx.lineWidth = 1.05;
    ctx.beginPath(); ctx.moveTo(0,a);
    ctx.bezierCurveTo(w/3,b,w*2/3,c,w,d); ctx.stroke();
    ctx.translate(w/2,h*.86);
    if (flat) ctx.rotate(Math.PI/2);
    ctx.font = '600 ' + Math.min(h*.064,w*.34) + 'px ' + serif;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(num,0,0,w*.85);
    ctx.restore();
  }
  return canvas;
}

/** 封面留白处的山水小景。书名决定山势，每本的图案都能复现。 */
export function coverInk(title: string, id: string, w: number, h: number, frameOnly = false) {
  const { ctx, canvas } = imprint(w, h, 3.5);
  const seed = (hashString(id) % 100) / 10;
  ctx.lineWidth = 0.7;
  ctx.strokeRect(9, 9, w - 26, h - 18);
  ctx.fillRect(w - 12, 0, .8, h);
  for (const step of [0.09, 0.32, 0.68, 0.91]) {
    ctx.fillRect(w - 12, h * step, 12, 1.15);
    ctx.beginPath();
    ctx.arc(w - 12, h * step, 1.75, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (frameOnly) return canvas;
  const columns = titleColumns(title, h * .51 / 15);
  columns.forEach((text, i) => {
    printColumn(ctx, text, w - 48 - i * 23, h * 0.36, h * .51, 18.5, 10.5);
  });
  ctx.lineWidth = 0.7;
  const end = w - 18;
  const horizon = new Array(end).fill(0);
  for (let layer = 0; layer < 3; layer++) {
    ctx.lineWidth = 0.45 + 0.2 * layer;
    ctx.beginPath();
    for (let x = 10; x < end; x++) {
      const phase = x / w * 6 + seed + layer * 1.5;
      const y = h * (.73 + layer * .052 + .054 * Math.sin(phase)
        + .018 * Math.sin(phase * 3 + 1) + .006 * Math.sin(phase * 12 + 3)
        + .0025 * Math.sin(phase * 31));
      const at = Math.max(y, horizon[x] + 1);
      if (at > y + .01) ctx.moveTo(x, at);
      else ctx.lineTo(x, at);
      horizon[x] = at;
    }
    ctx.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const x = 32 + ((i * 51 + seed * 13) % 92);
    ctx.fillRect(x, h * (.912 + (i % 3) * .011), 8 + ((i * 7) % 16), .5);
  }
  return canvas;
}
