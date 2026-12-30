import { countWords, readingMinutes } from '../content/reading';

export const commands = {
  heading: { label: '标题', before: '## ', after: '', placeholder: '标题', line: true },
  bold: { label: '粗体', before: '**', after: '**', placeholder: '粗体文字' },
  italic: { label: '斜体', before: '*', after: '*', placeholder: '斜体文字' },
  link: { label: '链接', before: '[', after: '](https://example.com)', placeholder: '链接文字' },
  quote: { label: '引用', before: '> ', after: '', placeholder: '引用内容', line: true },
  formula: { label: '公式', before: '$', after: '$', placeholder: 'a^2+b^2=c^2' },
  table: { label: '表格', before: '| 列一 | 列二 |\n| --- | --- |\n| ', after: ' | 内容 |\n', placeholder: '内容', line: true },
  code: { label: '代码块', before: '```\n', after: '\n```\n', placeholder: '代码', line: true },
  callout: { label: '提示块', before: '> [!TIP]\n> ', after: '\n', placeholder: '提示内容', line: true },
  footnote: { label: '脚注', before: '[^', after: ']\n\n[^注]: 脚注内容\n', placeholder: '注' },
  todo: { label: '待办列表', before: '- [ ] ', after: '', placeholder: '待办事项', line: true },
} as const;

export type StudioCommand = keyof typeof commands;

export const writingTemplates = {
  technical: { label: '技术笔记', sections: ['背景与目标', '方案与实现', '验证与结果', '参考资料'] },
  essay: { label: '随笔', sections: ['缘起', '记录', '余想'] },
  algorithm: { label: '算法题解', sections: ['题目与约束', '解题思路', '正确性说明', '复杂度分析', '代码与样例'] },
  reading: { label: '读书笔记', sections: ['书目信息', '内容摘记', '思考与回应', '延伸阅读'] },
} as const;

export type WritingTemplate = keyof typeof writingTemplates;

export function templateInsertion(existing: string, key: WritingTemplate) {
  const gap = !existing || existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  const headings = writingTemplates[key].sections.map(section => '## ' + section);
  return { text: gap + headings.join('\n\n\n') + '\n\n', cursor: gap.length + headings[0].length + 2 };
}

export interface PublishedPost { id: string; title: string; url: string; series?: string; volume?: number }
export function makeCommand(command: StudioCommand, selected: string, atLineStart: boolean) {
  const item = commands[command];
  const prefix = 'line' in item && item.line && !atLineStart ? '\n' : '';
  const content = selected || item.placeholder;
  return { text: prefix + item.before + content + item.after, start: prefix.length + item.before.length, end: prefix.length + item.before.length + content.length };
}
export function countText(markdown: string) {
  const count = countWords(markdown);
  return { count, minutes: readingMinutes(count) };
}
export function findTrigger(text: string, cursor: number) {
  const prefix = text.slice(0, cursor);
  const wiki = /\[\[([^\]\n|]*)$/.exec(prefix);
  if (wiki) return { kind: 'wiki' as const, query: wiki[1], from: cursor - wiki[0].length };
  const slash = /(?:^|\n)\/([^\s/]*)$/.exec(prefix);
  if (slash) return { kind: 'slash' as const, query: slash[1], from: cursor - slash[1].length - 1 };
  return null;
}
export function searchPosts(posts: PublishedPost[], query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return posts.filter(p => [p.id, p.title, p.series].some(s => s?.toLocaleLowerCase().includes(needle))).slice(0, 12);
}
export function wikiLink(post: PublishedPost) {
  return '[[' + post.id.replace(/[\[\]|\n]/g, '') + '|' + post.title.replace(/[\[\]|\n]/g, '') + ']]';
}
export function imageMarkdown(name: string, url: string) {
  return '![' + name.replace(/[\[\]\\\n\r]/g, '') + '](' + url + ')';
}
