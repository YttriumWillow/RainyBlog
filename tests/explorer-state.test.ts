import { describe, expect, it } from 'vitest';
import {
  countBy,
  filterPosts,
  readState,
  stateToQuery,
  type PostEntry,
} from '../src/lib/explorer-state';

const post = (over: Partial<PostEntry>): PostEntry => ({
  id: 'a',
  title: '标题',
  url: '/posts/a/',
  date: '2026-12-04',
  year: 2026,
  category: '技术',
  tags: [],
  description: '',
  words: 100,
  ...over,
});

const posts: PostEntry[] = [
  post({ id: 'a', title: '线性代数笔记', category: '技术', tags: ['数学'], date: '2026-11-28', year: 2026 }),
  post({ id: 'b', title: '雨天的书店', category: '随笔', tags: ['城市'], date: '2026-09-26', year: 2026, description: '下雨天' }),
  post({ id: 'c', title: 'Old Post', category: '技术', tags: ['数学', 'notes'], date: '2025-01-02', year: 2025 }),
];

describe('筛选', () => {
  it('关键词、年份、分类、标签之间是"且"', () => {
    expect(filterPosts(posts, { q: '', year: '', cat: '', tag: '', sort: 'new' }).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(filterPosts(posts, { q: '', year: '', cat: '技术', tag: '', sort: 'new' }).map((p) => p.id)).toEqual(['a', 'c']);
    expect(filterPosts(posts, { q: '', year: '', cat: '技术', tag: '数学', sort: 'new' }).map((p) => p.id)).toEqual(['a', 'c']);
    expect(filterPosts(posts, { q: '', year: '2025', cat: '技术', tag: '', sort: 'new' }).map((p) => p.id)).toEqual(['c']);
    expect(filterPosts(posts, { q: '', year: '', cat: '技术', tag: '城市', sort: 'new' })).toEqual([]);
  });

  it('关键词匹配标题、摘要、标签、分类，不区分大小写', () => {
    const hit = (q: string) => filterPosts(posts, { q, year: '', cat: '', tag: '', sort: 'new' }).map((p) => p.id);
    expect(hit('线性')).toEqual(['a']);
    expect(hit('下雨')).toEqual(['b']);
    expect(hit('notes')).toEqual(['c']);
    expect(hit('OLD')).toEqual(['c']);
    expect(hit('随笔')).toEqual(['b']);
  });

  it('系列可叠加分类和关键词，默认按卷号排列，显式修改后刷新不重置', () => {
    const data = [
      post({id:'first', series:'江南 #1', volume:1, date:'2023-06-01'}),
      post({id:'last', series:'江南 #1', volume:12, category:'生活', date:'2025-06-01'}),
      post({id:'second', series:'江南 #1', volume:2, date:'2024-06-01'}),
      post({id:'apart', series:'江南 #10', volume:2}),
    ];
    const state = readState(new URLSearchParams({series:'江南 #1'}));
    expect(filterPosts(data, state).map(p=>p.id)).toEqual(['first','second','last']);
    expect(filterPosts(data, {...state,cat:'生活',q:'江南'}).map(p=>p.id)).toEqual(['last']);
    expect(readState(new URLSearchParams(stateToQuery(state)))).toEqual(state);
    const manual = {...state,sort:'new'};
    expect(readState(new URLSearchParams(stateToQuery(manual)))).toEqual(manual);
    expect(filterPosts(data, manual).map(p=>p.id)).toEqual(['last','second','first']);
  });

  it('按日期排序', () => {
    const sort = (s: string) => filterPosts(posts, { q: '', year: '', cat: '', tag: '', sort: s }).map((p) => p.id);
    expect(sort('new')).toEqual(['a', 'b', 'c']);
    expect(sort('old')).toEqual(['c', 'b', 'a']);
  });

  it('按标题排序（用拉丁字母标题，结果不依赖 ICU 的中文排序规则）', () => {
    const ascii = [
      post({ id: 'a', title: 'Banana' }),
      post({ id: 'b', title: 'Apple' }),
      post({ id: 'c', title: 'Cherry' }),
    ];
    const sorted = filterPosts(ascii, { q: '', year: '', cat: '', tag: '', sort: 'title' }).map((p) => p.id);
    expect(sorted).toEqual(['b', 'a', 'c']);
  });
});

describe('状态与地址栏', () => {
  it('查询参数盖掉路由默认值', () => {
    const params = new URLSearchParams('tag=物理&sort=old');
    expect(readState(params, { tag: '数学' })).toEqual({ q: '', year: '', cat: '', tag: '物理', sort: 'old' });
    expect(readState(new URLSearchParams(''), { tag: '数学', cat: '技术' })).toEqual({
      q: '',
      year: '',
      cat: '技术',
      tag: '数学',
      sort: 'new',
    });
  });

  it('写回地址栏时空条件不出现，默认排序也不写', () => {
    expect(stateToQuery({ q: '', year: '', cat: '', tag: '', sort: 'new' })).toBe('');
    expect(stateToQuery({ q: '书', year: '2026', cat: '', tag: '城市', sort: 'old' })).toBe('?q=%E4%B9%A6&year=2026&tag=%E5%9F%8E%E5%B8%82&sort=old');
  });
});

describe('分组计数', () => {
  it('按分类、标签统计', () => {
    expect(countBy(posts, (p) => [p.category])).toEqual([
      { value: '技术', count: 2 },
      { value: '随笔', count: 1 },
    ]);
    expect(countBy(posts, (p) => p.tags)).toEqual([
      { value: '数学', count: 2 },
      { value: '城市', count: 1 },
      { value: 'notes', count: 1 },
    ]);
  });
});
