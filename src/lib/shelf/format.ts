export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 400));
}
