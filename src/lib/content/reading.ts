/** 中日韩字符逐字计，拉丁字母与数字按词计。 */
export function countWords(text: string): number {
  const cjk = text.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  return cjk + latin;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 400));
}
