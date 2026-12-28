import { describe, expect, it } from 'vitest';
import { makeSnippet, parseSearchPage, searchPage, searchPosts, searchUrl } from '../src/lib/content/search';
import type { Post } from '../src/lib/content/posts';

function post(index: number): Post {
  const id = 'p' + String(index).padStart(3, '0');
  return {
    id, filePath: '/tmp/' + id + '.md', mtimeMs: 0, size: 0,
    data: {
      title: '中文搜索 ' + id, date: new Date('2026-01-01T00:00:00Z'),
      category: '技术', tags: [], draft: false, book: undefined,
    },
    body: '正文',
  };
}

describe('搜索分页', () => {
  it('统计全部命中并稳定覆盖每一页', () => {
    const posts = Array.from({ length: 100 }, (_, i) => post(i)).reverse();
    const pages = [1, 2, 3, 4].map(page => searchPage(posts, '中文搜索', page));
    expect(pages.map(p => p.results.length)).toEqual([30, 30, 30, 10]);
    expect(pages.every(p => p.total === 100 && p.totalPages === 4 && p.pageSize === 30)).toBe(true);
    expect(new Set(pages.flatMap(p => p.results.map(r => r.id))).size).toBe(100);
    expect(pages[0].results[0].id).toBe('p000');
    expect(searchPosts(posts, '中文搜索')).toHaveLength(30);
  });

  it('处理非法页码、越界和空结果', () => {
    for (const value of [null, '', '0', '-1', '2.5', '1e2', '99999999999999999999']) {
      expect(parseSearchPage(value)).toBe(1);
    }
    expect(parseSearchPage('2')).toBe(2);
    const posts = Array.from({ length: 31 }, (_, i) => post(i));
    expect(searchPage(posts, '中文', 999).page).toBe(2);
    expect(searchPage(posts, '中文', -1).page).toBe(1);
    expect(searchPage(posts, '不存在', 99)).toMatchObject({ total: 0, page: 1, totalPages: 1, results: [] });
    expect(searchPage(posts, '')).toMatchObject({ total: 0, page: 1, results: [] });
  });

  it('分页链接保留中文和特殊字符', () => {
    const url = new URL(searchUrl('中文 & C++', 2), 'https://example.test');
    expect(url.searchParams.get('q')).toBe('中文 & C++');
    expect(url.searchParams.get('page')).toBe('2');
    expect(searchUrl('')).toBe('/search/');
    expect(new URL(searchUrl('中文'), url).searchParams.has('page')).toBe(false);
  });

  it('代码块及行内代码命中可见且安全转义', () => {
    const body = '前言\n\n```ts\nconst foo_bar = "<script>";\n```\n后文';
    const snippet = makeSnippet(body, ['foo_bar']);
    expect(snippet).toContain('<mark>foo_bar</mark>');
    expect(snippet).toContain('&lt;script&gt;');
    expect(snippet).not.toContain('<script>');
    expect(makeSnippet('调用 `foo_bar()`', ['foo_bar'])).toContain('<mark>foo_bar</mark>()');
    const entry = { ...post(1), body };
    expect(searchPage([entry], 'foo_bar').results[0].snippet).toContain('<mark>foo_bar</mark>');
  });
});
