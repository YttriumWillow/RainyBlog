import { describe, expect, it } from 'vitest';
import { makeSnippet, searchPosts } from '../src/lib/content/search';
import type { Post } from '../src/lib/content/posts';

const post = (id: string, data: Partial<Post['data']>, body: string): Post => ({
  id,
  filePath: '/tmp/' + id + '.md',
  mtimeMs: 0,
  size: 0,
  data: {
    title: data.title ?? id,
    date: data.date ?? new Date('2026-12-04T00:00:00Z'),
    category: data.category ?? '技术',
    tags: data.tags ?? [],
    description: data.description,
    draft: false,
    book: undefined,
  },
  body,
});

describe('搜索打分', () => {
  it('标题命中（3 分）排在只有正文命中（1 分）的前面', () => {
    const results = searchPosts(
      [
        post('body-only', {}, '这篇正文里提到了特征值'),
        post('title-hit', { title: '特征值笔记' }, '正文没有这个词'),
      ],
      '特征值',
    );
    expect(results.map((r) => r.id)).toEqual(['title-hit', 'body-only']);
    expect(results[0].score).toBe(3);
    expect(results[1].score).toBe(1);
  });

  it('标签和分类各算 2 分', () => {
    const results = searchPosts(
      [
        post('tag', { tags: ['线性代数'] }, '正文'),
        post('category', { category: '线性代数' }, '正文'),
        post('desc', { description: '线性代数' }, '正文'),
      ],
      '线性代数',
    );
    expect(results.map((r) => r.score)).toEqual([2, 2, 2]);
  });

  it('多个词要求全部命中', () => {
    const results = searchPosts(
      [post('both', { title: '线性代数' }, '特征值'), post('one', { title: '线性代数' }, '别的')],
      '线性代数 特征值',
    );
    expect(results.map((r) => r.id)).toEqual(['both']);
  });

  it('同分时新的在前，最多 30 条', () => {
    const posts = Array.from({ length: 40 }, (_, i) =>
      post('p' + String(i).padStart(2, '0'), { title: '关键词', date: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000) }, '正文'),
    );
    const results = searchPosts(posts, '关键词');
    expect(results).toHaveLength(30);
    expect(results[0].id).toBe('p39');
    expect(results[29].id).toBe('p10');
  });

  it('空查询什么都不返回', () => {
    expect(searchPosts([post('a', {}, '正文')], '   ')).toEqual([]);
  });
});

describe('摘要片段', () => {
  it('命中处包上 <mark>，其余内容被转义', () => {
    const snippet = makeSnippet('前面 <script>alert(1)</script> 后面有特征值这个词', ['特征值']);
    // 摘要窗口从命中处往前留三分之一，<script> 的开头可能被截掉，但剩下的部分必须都是转义过的
    expect(snippet).toContain('&lt;/script&gt;');
    expect(snippet).not.toContain('<script>');
    expect(snippet).toContain('<mark>特征值</mark>');
  });

  it('截成 80 字左右，命中处前面留一点上下文', () => {
    const body = '甲'.repeat(200) + '命中词' + '乙'.repeat(200);
    const snippet = makeSnippet(body, ['命中词']);
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet).toContain('<mark>命中词</mark>');
    // 去掉标记和省略号之后的纯文本长度应该在 80 上下
    expect(snippet.replace(/<[^>]+>/g, '').replace(/…/g, '').length).toBe(80);
  });

  it('一个词出现多次时全部高亮；紧挨着的两次合并成一个', () => {
    expect(makeSnippet('abc x abc', ['abc'])).toBe('<mark>abc</mark> x <mark>abc</mark>');
    expect(makeSnippet('abcabc', ['abc'])).toBe('<mark>abcabc</mark>');
  });
});
