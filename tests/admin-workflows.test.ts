import { describe, expect, it } from 'vitest';
import { defaultSite } from '../src/data/site';
import { catalogQuery, catalogUrl, describe as rowFor, pageOf, pageSize, rowDate } from '../src/lib/admin/catalog';
import { dirtyPanes, movedLink, paneFromHash, settingsPaneFor } from '../src/lib/admin/settings-model';
import { taxonomyIndex } from '../src/lib/admin/taxonomy-index';
import type { Post } from '../src/lib/content/posts';
import { postSchema } from '../src/lib/content/schema';

const query = (params = '') => catalogQuery(new URLSearchParams(params));
const now = Date.parse('2026-08-01T12:00:00Z');
const post = (id:string, fields = {}):Post => ({
  id, filePath:id + '.md', size:1, mtimeMs:0, body:'正文不参与搜索',
  data:postSchema.parse({ title:'夏天', date:'2026-01-01', category:'日记', ...fields }),
});

describe('文章管理', () => {
  it('限制跳页与未知筛选，只保留有效的查询条件', () => {
    expect(query('state=toString&sort=x&page=-1')).toEqual(query());
    expect(query('state=__proto__&page=1.2&redirect=https://example.org')).toEqual(query());
    expect(catalogUrl(query('state=draft&q=Ice%20Tea&sort=updated&page=2&category=A%26B')))
      .toBe('/admin/?q=Ice+Tea&category=A%26B&state=draft&sort=updated&page=2');
    expect(query('q='+'a'.repeat(300)).q.length).toBe(160);
    const view = query('state=work&sort=updated&page=3&next=https://example.org');
    expect(catalogUrl(view,'post')).toBe('/admin/posts/post/?state=work&sort=updated&page=3');
    expect(catalogUrl(view)).toBe('/admin/?state=work&sort=updated&page=3');
  });
  it('公开文章与改稿并存，冲突中的定时改稿不计为待发布', () => {
    const data = post('revision',{ title:'第二版', publishAt:new Date(now+1000) }).data;
    const live = post('published');
    const rows = [
      rowFor(live,{data,conflict:false},now),
      rowFor(post('other'),{data,conflict:true},now),
      ...[{visibility:'private'},{visibility:'unlisted'},{draft:true},{publishAt:new Date(now+1)}]
        .map((d,i)=>rowFor(post('p'+i,d),undefined,now)),
    ];
    const page = pageOf(rows,query('state=scheduled'));
    expect(page.counts).toEqual({all:6,published:2,work:2,scheduled:2,draft:1,private:1,unlisted:1});
    expect(page.total).toBe(2);
    expect(pageOf(rows,query('q=第二版&state=work')).total).toBe(2);
    expect(rowFor(live,{data,conflict:false},now+1000).states).toEqual(['all','published','work']);
  });
  it('组合标题、分类、系列、标签与文件名，大小写不敏感，不搜索正文', () => {
    const rows = [rowFor(post('hello',{series:'Notes',tags:['Blue','秋天']}),undefined,now),
      rowFor(post('two',{category:'随笔',tags:['Blue']}),undefined,now)];
    expect(pageOf(rows,query('q=NOTE+blue+夏+he')).total).toBe(1);
    expect(pageOf(rows,query('q=blue&category=随笔')).items).toEqual([rows[1]]);
    expect(pageOf(rows,query('q=正文')).items).toEqual([]);
  });
  it('分页在最后一页收敛，最近修改按北京时间显示，未来预约不抬高排序', () => {
    const rows = Array.from({length:pageSize*3+1},(_,i)=>rowFor(post('a'+i),undefined,now));
    expect(pageOf(rows,query('page=500'))).toMatchObject({page:4,pages:4,total:rows.length,items:[rows.at(-1)]});
    expect(pageOf([],query('page=50'))).toMatchObject({page:1,pages:1,items:[]});
    const scheduled = rowFor(post('plan',{publishAt:'2030-01-01',updatedAt:'2026-01-01T16:00:00Z'}),undefined,now);
    const recent = rowFor(post('today',{updatedAt:'2026-03-03'}),undefined,now);
    expect(rowDate(scheduled,'updated')).toBe('2026-01-02');
    expect(rowDate(scheduled,'date')).toBe('2026-01-01');
    expect(pageOf([scheduled,recent],query('sort=updated')).items).toEqual([recent,scheduled]);
  });
});

describe('设置与分类', () => {
  it('只有引用该页面的本地导航需要改名，保留参数和锚点', () => {
    expect(movedLink('/p/a?q=1#start','a','b')).toBe('/p/b/?q=1#start');
    expect(movedLink('/p/a/','a','b')).toBe('/p/b/');
    for (const address of ['/p/aa/','/p/a/more/','https://example.org/p/a/','/archive/']) {
      expect(movedLink(address,'a','b')).toBeUndefined();
    }
  });
  it('页面、装帧和账户信息的更改分别标记，忽略空的继承规则', () => {
    const before = structuredClone(defaultSite), next = structuredClone(before);
    next.binding.categories.Example = {};
    expect(dirtyPanes(before,next)).toEqual([]);
    next.binding.density = before.binding.density === 4 ? 5 : 4;
    next.title += ' change';
    next.pages.push({slug:'page',title:'页',body:'x'.repeat(160000)});
    expect(dirtyPanes(before,next)).toEqual(['identity','pages','binding']);
    expect(paneFromHash('#history')).toBe('history');
    expect(paneFromHash('#oops')).toBe('identity');
    expect(settingsPaneFor('nav.1.href')).toBe('navigation');
    expect(settingsPaneFor('pages.2.title')).toBe('pages');
  });
  it('按书架顺序聚合分类，标签按文章去重，改稿单独计数', () => {
    const index = taxonomyIndex([
      {category:'A',tags:['x','x'],work:{category:'B',tags:['x','z']}},
      {category:'C',tags:['y']},
    ],['C','B']);
    expect(index.categories).toEqual(['C','B','A']);
    expect(index.count('tag','x')).toEqual({live:1,work:1});
    expect(index.count('category','B')).toEqual({live:0,work:1});
  });
});
