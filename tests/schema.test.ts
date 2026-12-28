import { describe, expect, it } from 'vitest';
import { formatIssues, postSchema } from '../src/lib/content/schema';

describe('文章 frontmatter 的校验（postSchema）', () => {
  it('接受一份完整的 frontmatter，日期变成 Date', () => {
    const data = postSchema.parse({
      title: '标题',
      date: '2026-12-04',
      category: '技术',
      tags: ['数学', '笔记'],
      description: '一句话摘要',
      draft: false,
    });
    expect(data.date).toBeInstanceOf(Date);
    // 只有日期没有时间：按 UTC 解读，和全站的 formatDate 一致
    expect(data.date.toISOString()).toBe('2026-12-04T00:00:00.000Z');
    expect(data.tags).toEqual(['数学', '笔记']);
  });

  it('没写的可选字段有默认值', () => {
    const data = postSchema.parse({ title: '标题', date: '2026-12-04', category: '技术' });
    expect(data.tags).toEqual([]);
    expect(data.draft).toBe(false);
    expect(data.description).toBeUndefined();
    expect(data.book).toBeUndefined();
  });

  it('book 里的空串和 null 当成"没写"', () => {
    const data = postSchema.parse({
      title: '标题',
      date: '2026-12-04',
      category: '技术',
      book: { height: '', thickness: null, flat: '' },
    });
    // 三个字段都被归一成了 undefined，book 本身保留成一个空对象
    expect(data.book?.height).toBeUndefined();
    expect(data.book?.thickness).toBeUndefined();
    expect(data.book?.flat).toBeUndefined();
  });

  it('description 的空串原样保留（列表里按"没有摘要"处理）', () => {
    const data = postSchema.parse({ title: 't', date: '2026-12-04', category: 'c', description: '' });
    expect(data.description).toBe('');
  });

  it('book 整个写成空串时也当成没写', () => {
    const data = postSchema.parse({ title: 't', date: '2026-12-04', category: 'c', book: '' });
    expect(data.book).toBeUndefined();
  });

  it('缺必填字段时报错，并指出是哪个字段', () => {
    const result = postSchema.safeParse({ date: '2026-12-04' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const message = formatIssues(result.error);
      expect(message).toContain('title');
      expect(message).toContain('category');
    }
  });

  it('book 的取值范围有约束', () => {
    const base = { title: 't', date: '2026-12-04', category: 'c' };
    expect(postSchema.safeParse({ ...base, book: { height: 1.5 } }).success).toBe(false);
    expect(postSchema.safeParse({ ...base, book: { thickness: 0.1 } }).success).toBe(false);
    expect(postSchema.safeParse({ ...base, book: { height: 0.8, thickness: 3, flat: true } }).success).toBe(true);
  });
});
