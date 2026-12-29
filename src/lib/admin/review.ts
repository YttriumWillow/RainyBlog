import { FIELD_NAMES, type RecoveryFields } from './autosave';
import { compareText, type ComparisonLine } from './compare';

const labels = {
  title: '标题', date: '日期', category: '分类', series: '系列', volume: '卷号', tags: '标签', description: '摘要',
  hero: '头图', heroFocus: '头图焦点', publishAt: '预约时间', visibility: '可见性', fileName: '文件名',
};
const visibility = new Map([['public','公开'],['unlisted','仅链接可见'],['private','私密']]);
function display(field: string, value: string) {
  if (!value) return '（未填写）';
  if (field === 'visibility') return visibility.get(value) ?? value;
  if (field === 'publishAt') return value.replace('T', ' ') + '（北京时间）';
  if (field === 'heroFocus') return value + '%';
  return value;
}

/** 旧备份可能没有新增字段，恢复时只替换备份中有的值，预览遵循相同规则。 */
export function compareFields(before: RecoveryFields, after: RecoveryFields) {
  const changes = [];
  for (const key of FIELD_NAMES) {
    if (key === 'body') continue;
    const oldValue = before[key] ?? '';
    const newValue = after[key];
    if (newValue === undefined || oldValue === newValue) continue;
    changes.push({ label: labels[key], oldValue: display(key, oldValue), newValue: display(key, newValue) });
  }
  const body = before.body ?? '';
  return { changes, body: compareText(body, after.body ?? body) };
}

/** 变更两侧各留两行，长文只展示有改动的段落。 */
export function contextLines(lines: ComparisonLine[]) {
  const rows: Array<ComparisonLine | null> = [];
  let next = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind === 'same') continue;
    if (i - 2 > next) rows.push(null);
    next = Math.max(next, i - 2);
    const end = Math.min(lines.length, i + 3);
    while (next < end) rows.push(lines[next++]);
  }
  if (next && next < lines.length) rows.push(null);
  return rows;
}

function element(tag: string, text: string, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function renderReview(target: HTMLElement, before: RecoveryFields, after: RecoveryFields, direction: string) {
  const { changes, body } = compareFields(before,after);
  const delta = !body.ok ? body.reason : body.added || body.removed
    ? `正文新增 ${body.added} 行，删除 ${body.removed} 行` : '正文相同';
  target.replaceChildren(element('p',direction,'review-direction'),element('p',`${changes.length} 项文章信息有变化，${delta}`));
  for (const change of changes) {
    const row = element('div', '', 'review-field');
    row.append(element('b',change.label),element('del','− ' + change.oldValue),element('ins','+ ' + change.newValue));
    target.append(row);
  }
  if (body.ok && (body.added || body.removed)) {
    const block = element('div', '', 'review-body');
    block.tabIndex = 0;
    block.setAttribute('role','region');
    block.setAttribute('aria-label','正文差异');
    for (const line of contextLines(body.lines)) {
      if (!line) { block.append(element('div','⋯','review-gap')); continue; }
      const number = line.kind === 'removed' ? line.oldNumber : line.newNumber;
      const sign = line.kind === 'removed' ? '−' : line.kind === 'added' ? '+' : ' ';
      const row = element('div', '', 'review-line review-' + line.kind);
      row.append(element('span', number + ' ' + sign), element('code',line.text));
      block.append(row);
    }
    target.append(block);
  } else if (!body.ok && after.body) {
    const raw = element('pre',after.body,'review-body');
    raw.tabIndex = 0;
    target.append(element('p','目标版本正文'),raw);
  }
}
