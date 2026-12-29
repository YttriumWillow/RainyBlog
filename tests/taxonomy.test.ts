import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { transformTaxonomy } from '../src/lib/admin/taxonomy';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const post = (category: string, tags: string[]) => '---\r\ntitle: 测试\r\ndate: 2026-01-01\r\ncategory: ' + category + '\r\ntags: ' + JSON.stringify(tags) + '\r\ncustom: yes\r\n---\r\n\r\n正文 技术 原样\r\n';
const pack = (v: unknown) => Buffer.from(JSON.stringify(v));
describe('taxonomy', () => {
  it('renames frontmatter and associated shelf settings without changing body', () => {
    const raw = post('技术',['甲']);
    const files = new Map([['posts/a.md',Buffer.from(raw)],['shelf-display.json',pack({books:{},decors:[{id:'d',bayKey:'技术#1'}],quietBays:['技术#2'],categories:['技术'],sort:{技术:'title'},order:{技术:['a']},extra:1})],['site.json',pack({binding:{categories:{技术:{tone:'dai'}}}})],['other',Buffer.from('unchanged')]]);
    const out = transformTaxonomy(files,{kind:'category-rename',from:'技术',to:'编程'});
    expect(out.get('posts/a.md')!.toString()).toContain('正文 技术 原样\r\n');
    expect(out.get('posts/a.md')!.toString()).toContain('category: 编程');
    const shelf = JSON.parse(out.get('shelf-display.json')!.toString());
    expect(shelf.decors[0].bayKey).toBe('编程#1');
    expect(shelf.quietBays).toEqual(['编程#2']);
    expect(shelf.sort).toEqual({编程:'title'});
    expect(shelf.order).toEqual({编程:['a']});
    expect(JSON.parse(out.get('site.json')!.toString()).binding.categories).toEqual({编程:{tone:'dai'}});
    expect(out.get('other')).toEqual(files.get('other'));
    expect(files.get('posts/a.md')!.toString()).toBe(raw);
  });
  it('updates independent work and base while keeping scheduling fields', () => {
    const raw = post('技术',['甲']), work = post('生活',['甲','乙']);
    const files = new Map([['posts/a.md',Buffer.from(raw)],['working/a.json',pack({base:hash(raw),text:work,extra:2})]]);
    const out = transformTaxonomy(files,{kind:'tag-merge',from:'甲',to:'乙'});
    const saved = JSON.parse(out.get('working/a.json')!.toString());
    expect(saved.base).toBe(hash(out.get('posts/a.md')!.toString()));
    expect(saved.extra).toBe(2);
    expect(saved.text).toContain('正文 技术 原样');
    expect(() => transformTaxonomy(new Map([...files,['working/a.json',pack({base:'bad',text:work})]]),{kind:'tag-cleanup'})).toThrow(/冲突/);
  });
  it('rejects unknown selected ids and removes tags only in selected articles', () => {
    const files = new Map([['posts/a.md',Buffer.from(post('技术',['甲']))],['posts/b.md',Buffer.from(post('生活',['甲']))]]);
    expect(() => transformTaxonomy(files,{kind:'tag-add',ids:['missing'],tags:['乙']})).toThrow();
    const out = transformTaxonomy(files,{kind:'tag-remove',ids:['a'],tags:['甲']});
    expect(out.get('posts/b.md')).toEqual(files.get('posts/b.md'));
    expect(out.get('posts/a.md')!.toString()).toContain('tags: []');
  });
});
