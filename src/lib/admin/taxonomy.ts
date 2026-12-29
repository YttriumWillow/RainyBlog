import { createHash } from 'node:crypto';
import { parseDocument } from 'yaml';
import { postSchema } from '../content/schema';
import { createDefaultShelfDisplayConfig } from '../archive-wall/display';

type Obj = Record<string, unknown>;
export type TaxonomyInput =
  | { kind: 'category-rename' | 'category-merge' | 'tag-rename' | 'tag-merge'; from: string; to: string }
  | { kind: 'category-order'; categories: string[] }
  | { kind: 'category-move'; ids: string[]; to: string }
  | { kind: 'tag-add' | 'tag-remove'; ids: string[]; tags: string[] }
  | { kind: 'tag-cleanup' };

const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const record = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const unique = (a: string[]) => [...new Set(a)];
function name(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 80 || /[\r\n#]/.test(v)) throw new Error('名称不能为空，最长 80 字，不能包含换行或 #。');
  if (['__proto__', 'constructor', 'prototype'].includes(v.trim())) throw new Error('请使用其他名称。');
  return v.trim();
}
function names(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 10000) throw new Error('列表格式不正确。');
  return unique(v.map(name));
}
function inputOf(v: unknown): TaxonomyInput {
  if (!record(v)) throw new Error('操作格式不正确。');
  switch (v.kind) {
    case 'category-rename': case 'category-merge': case 'tag-rename': case 'tag-merge': {
      const from = name(v.from), to = name(v.to);
      if (from === to) throw new Error('两个名称必须不同。');
      return { kind: v.kind, from, to };
    }
    case 'category-order': return { kind: v.kind, categories: names(v.categories) };
    case 'category-move': return { kind: v.kind, ids: names(v.ids), to: name(v.to) };
    case 'tag-add': case 'tag-remove': return { kind: v.kind, ids: names(v.ids), tags: names(v.tags) };
    case 'tag-cleanup': return { kind: v.kind };
    default: throw new Error('未知操作。');
  }
}
function editMarkdown(raw: string, change: (data: Obj) => boolean): string {
  const m = raw.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))([\s\S]*)$/);
  if (!m) throw new Error('文章元数据格式不正确。');
  const doc = parseDocument(m[2]);
  if (doc.errors.length) throw new Error('文章元数据无法解析。');
  const data = doc.toJS();
  if (!record(data) || !postSchema.safeParse(data).success) throw new Error('文章元数据校验失败。');
  const next = { ...data };
  if (!change(next)) return raw;
  for (const key of ['category', 'tags']) {
    if (JSON.stringify(next[key]) !== JSON.stringify(data[key])) doc.set(key, next[key]);
  }
  const eol = m[1].endsWith('\r\n') ? '\r\n' : '\n';
  return m[1] + doc.toString({ lineWidth: 0 }).replace(/\n$/, '').replace(/\n/g, eol) + m[3] + m[4];
}
function json(raw: Buffer, file: string): Obj {
  try { const v: unknown = JSON.parse(raw.toString()); if (record(v)) return v; } catch { /* report file only */ }
  throw new Error(file + ' 格式不正确。');
}
function writeJson(out: Map<string, Buffer>, file: string, value: Obj) {
  const previous = out.get(file);
  if (previous && JSON.stringify(json(previous, file)) === JSON.stringify(value)) return;
  out.set(file, Buffer.from(JSON.stringify(value, null, 2) + '\n'));
}
function renameKey(obj: Obj, from: string, to: string) {
  if (!Object.hasOwn(obj, from)) return;
  if (!Object.hasOwn(obj, to)) Object.defineProperty(obj, to, { value: obj[from], writable: true, enumerable: true, configurable: true });
  delete obj[from];
}
export function transformTaxonomy(files: Map<string, Buffer>, input: unknown): Map<string, Buffer> {
  const op = inputOf(input);
  const out = new Map(files);
  const posts = [...files.keys()].filter(k => /^posts\/[^/]+\.md$/.test(k) && !k.startsWith('posts/_'));
  const ids = new Set(posts.map(k => k.slice(6, -3)));
  if ('ids' in op && (!op.ids.length || op.ids.some(id => !ids.has(id)))) throw new Error('所选文章不存在或未选择文章。');
  if ('tags' in op && !op.tags.length) throw new Error('请选择标签。');
  const selected = 'ids' in op ? new Set(op.ids) : null;
  const categories = new Set<string>(), tags = new Set<string>();
  const collect = (data: Obj) => { categories.add(String(data.category)); for (const t of (data.tags as string[] | undefined) ?? []) tags.add(t); return false; };
  for (const file of posts) editMarkdown(files.get(file)!.toString(), collect);
  for (const [file, buf] of files) if (/^working\/[^/]+\.json$/.test(file)) {
    const work = json(buf, file);
    const post = files.get('posts/' + file.slice(8, -5) + '.md');
    if (!post || typeof work.text !== 'string' || work.base !== hash(post)) throw new Error(file + ' 与正式版存在冲突，请先在编辑器核对。');
    editMarkdown(work.text, collect);
  }
  if ((op.kind === 'category-rename' || op.kind === 'category-merge') && !categories.has(op.from)) throw new Error('来源分类不存在。');
  if (op.kind === 'category-rename' && categories.has(op.to)) throw new Error('目标分类已存在，请使用合并。');
  if (op.kind === 'category-merge' && !categories.has(op.to)) throw new Error('目标分类不存在。');
  if ((op.kind === 'tag-rename' || op.kind === 'tag-merge') && !tags.has(op.from)) throw new Error('来源标签不存在。');
  if (op.kind === 'tag-rename' && tags.has(op.to)) throw new Error('目标标签已存在，请使用合并。');
  if (op.kind === 'tag-merge' && !tags.has(op.to)) throw new Error('目标标签不存在。');
  if (op.kind === 'category-order' && (op.categories.length !== categories.size || op.categories.some(c => !categories.has(c)))) throw new Error('排序须包含全部分类。');
  const change = (id: string) => (data: Obj) => {
    if (selected && !selected.has(id)) return false;
    const before = JSON.stringify([data.category, data.tags]);
    if ((op.kind === 'category-rename' || op.kind === 'category-merge') && data.category === op.from) data.category = op.to;
    if (op.kind === 'category-move') data.category = op.to;
    const old = (data.tags as string[] | undefined) ?? [];
    if ((op.kind === 'tag-rename' || op.kind === 'tag-merge') && old.includes(op.from)) {
      const mapped = old.map(t => t === op.from ? op.to : t);
      let seen = false;
      data.tags = mapped.filter(t => t !== op.to || (!seen && (seen = true)));
    }
    if (op.kind === 'tag-add') data.tags = [...old, ...op.tags.filter(t => !old.includes(t))];
    if (op.kind === 'tag-remove') data.tags = old.filter(t => !op.tags.includes(t));
    if (op.kind === 'tag-cleanup' && data.tags) data.tags = unique(old.filter(t => t.trim()));
    return before !== JSON.stringify([data.category, data.tags]);
  };
  for (const file of posts) {
    const id = file.slice(6, -3);
    const raw = files.get(file)!.toString();
    const next = editMarkdown(raw, change(id));
    if (next !== raw) out.set(file, Buffer.from(next));
    const wf = 'working/' + id + '.json';
    if (files.has(wf)) {
      const work = json(files.get(wf)!, wf);
      const text = editMarkdown(work.text as string, change(id));
      const base = hash(next);
      if (text !== work.text || base !== work.base) writeJson(out, wf, { ...work, text, base });
    }
  }
  if (op.kind === 'category-order' || op.kind === 'category-rename' || op.kind === 'category-merge') {
    const file = 'shelf-display.json';
    const cfg: Obj = files.has(file) ? json(files.get(file)!, file) : { ...createDefaultShelfDisplayConfig() };
    if (op.kind === 'category-order') cfg.categories = op.categories;
    else {
      const { from, to } = op;
      if (Array.isArray(cfg.categories)) cfg.categories = unique((cfg.categories as string[]).map(c => c === from ? to : c));
      for (const key of ['sort', 'order']) if (record(cfg[key])) {
        const obj = cfg[key] as Obj;
        if (key === 'order' && Array.isArray(obj[from]) && Array.isArray(obj[to])) obj[to] = unique([...(obj[to] as string[]), ...(obj[from] as string[])]);
        renameKey(obj, from, to);
      }
      const bay = (s: string) => s.startsWith(from + '#') && /^\d+$/.test(s.slice(from.length + 1)) ? to + s.slice(from.length) : s;
      if (Array.isArray(cfg.decors)) cfg.decors = cfg.decors.map(d => record(d) && typeof d.bayKey === 'string' ? { ...d, bayKey: bay(d.bayKey) } : d);
      if (Array.isArray(cfg.quietBays)) cfg.quietBays = unique((cfg.quietBays as string[]).map(bay));
      const sf = 'site.json';
      if (files.has(sf)) {
        const site = json(files.get(sf)!, sf);
        const parent = record(site.binding) ? site.binding : record(site.site) && record(site.site.binding) ? site.site.binding : undefined;
        if (parent && record(parent.categories) && Object.hasOwn(parent.categories, from)) {
          renameKey(parent.categories, from, to);
          writeJson(out, sf, site);
        }
      }
      const lf = 'shelf-layout.json';
      if (files.has(lf)) {
        const layout = json(files.get(lf)!, lf);
        const structure = record(layout.structure) ? layout.structure : layout;
        let changed = false;
        if (Array.isArray(structure.rows)) for (const row of structure.rows) if (record(row) && Array.isArray(row.cells)) for (const cell of row.cells) if (record(cell) && cell.category === from) { cell.category = to; changed = true; }
        if (changed) writeJson(out, lf, layout);
      }
    }
    writeJson(out, file, cfg);
  }
  return out;
}
