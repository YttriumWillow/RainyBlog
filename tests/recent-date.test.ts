import { describe, expect, it } from 'vitest';
import { recentDate } from '../src/lib/content/recent-date';
import { postSchema } from '../src/lib/content/schema';

const data = (fields: Record<string, unknown> = {}) => postSchema.parse({
  title: '文章', date: '2026-12-01', category: '随笔', ...fields,
});

describe('首页最近更新日期', () => {
  it('没有修订时间时保留仅日期的日历日', () => {
    expect(recentDate(data())).toEqual({ date: '2026-12-01', revised: false });
  });
  it('预约和实际发布时间按北京时间跨日显示', () => {
    expect(recentDate(data({ publishAt: '2026-12-02T16:30:00Z' })))
      .toEqual({ date: '2026-12-03', revised: false });
    expect(recentDate(data({ publishedAt: '2026-12-02T16:30:00Z' })))
      .toEqual({ date: '2026-12-03', revised: false });
  });
  it('修订跨日显示修订日期，同一天遵循文章页只显示发表日期的约定', () => {
    expect(recentDate(data({ updatedAt: '2026-12-01T16:01:00Z' })))
      .toEqual({ date: '2026-12-02', revised: true });
    expect(recentDate(data({ updatedAt: '2026-12-01T10:00:00Z' })))
      .toEqual({ date: '2026-12-01', revised: false });
  });
  it('早于预约发布时间的修订不算发布后的修订', () => {
    expect(recentDate(data({ publishAt: '2026-12-03T01:00:00Z', updatedAt: '2026-12-02T01:00:00Z' })))
      .toEqual({ date: '2026-12-03', revised: false });
  });
});
