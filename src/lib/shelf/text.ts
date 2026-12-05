/** 书脊标题的排版规则，2D（SVG）和 3D（Canvas）共用。 */

/** 竖排时把标点换成竖排专用字形，否则会停在格子中间。 */
const VERTICAL_FORMS: Record<string, string> = {
  '：': '︓',
  '，': '︐',
  '、': '︑',
  '。': '︒',
  '「': '﹁',
  '」': '﹂',
  '『': '﹃',
  '』': '﹄',
  '（': '︵',
  '）': '︶',
  '《': '︽',
  '》': '︾',
  '…': '︙',
  '—': '︱',
  '～': '︴',
  '？': '︖',
  '！': '︕',
};

export const toVertical = (s: string) =>
  [...s].map((ch) => VERTICAL_FORMS[ch] ?? ch).join('');

export const hasCJK = (s: string) => /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(s);

/** 标题太长就截断并加省略号。maxUnits 是可用的长度，fs 是字号。 */
export function fitTitle(title: string, maxUnits: number, fs: number, cjk: boolean): string {
  const advance = cjk ? fs * 1.06 : fs * 0.56;
  const max = Math.floor(maxUnits / advance);
  const chars = [...title];
  if (max < 1) return '';
  if (chars.length <= max) return title;
  return chars.slice(0, Math.max(1, max - 1)).join('') + '…';
}

/** 书脊标题的字号（书架单位）：随书脊宽度变化，太窄就不显示。 */
export function spineFontSize(shortSide: number): number {
  const fs = Math.min(shortSide * 0.5, 1.55);
  return fs < 0.62 ? 0 : fs;
}
