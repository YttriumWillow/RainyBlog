import { diffLines } from 'diff';

/** 若已有独立改稿，默认显示从正式文件到改稿的变化。点击某条快照时仍与正式文件比较。 */
export function selectVersions(ids: string[], hasWork: boolean, from = '', to = '') {
  const allowed = new Set(['live', ...ids]);
  if (hasWork) allowed.add('work');
  const defaultToWork = hasWork && !from && !to;
  const left = from || (defaultToWork || to === 'work' ? 'live' : ids[0] ?? 'live');
  const right = to || (defaultToWork ? 'work' : 'live');
  return { from: left, to: right, valid: allowed.has(left) && allowed.has(right) };
}

export interface ComparisonLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
  oldNumber?: number;
  newNumber?: number;
}

export type Comparison =
  | { ok: true; lines: ComparisonLine[]; added: number; removed: number }
  | { ok: false; reason: string };

/** 限制比较耗时和输入大小，避免大文件占用后台请求。 */
export function compareText(before: string, after: string): Comparison {
  const normalize = (text: string) => text.replace(/\r\n/g, '\n');
  const a = normalize(before);
  const b = normalize(after);
  if (a.length > 512_000 || b.length > 512_000 ||
      a.split('\n').length > 6000 || b.split('\n').length > 6000) {
    return { ok: false, reason: '内容过大，无法在线比较。' };
  }
  const changes = diffLines(a, b, { timeout: 200, maxEditLength: 1000 });
  if (!changes) return { ok: false, reason: '变更过多，比较已停止。' };
  const lines: ComparisonLine[] = [];
  let oldNumber = 1;
  let newNumber = 1;
  let added = 0;
  let removed = 0;
  for (const change of changes) {
    const kind = change.added ? 'added' : change.removed ? 'removed' : 'same';
    const values = change.value.split('\n');
    if (values[values.length - 1] === '') values.pop();
    for (const text of values) {
      const line: ComparisonLine = { kind, text };
      if (kind !== 'added') line.oldNumber = oldNumber++;
      if (kind !== 'removed') line.newNumber = newNumber++;
      if (kind === 'added') added++;
      if (kind === 'removed') removed++;
      lines.push(line);
    }
  }
  return { ok: true, lines, added, removed };
}
