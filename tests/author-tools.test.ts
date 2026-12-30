import { describe, expect, it } from 'vitest';
import { matchQuickLinks, quickPosts } from '../src/lib/admin/quick-find';
import { copyBinding, followRules } from '../src/lib/archive-wall/binding';
import type { ShelfBookConfig } from '../src/lib/archive-wall/display';
import { postSchema } from '../src/lib/content/schema';
import type { Post } from '../src/lib/content/posts';

const make = (id: string, title: string, n = 1): Post => ({
  id, filePath: '', mtimeMs: 0, size: 0, body: '草稿正文不出现在响应中',
  data: postSchema.parse({ title, date: new Date(2025, 0, n), category: '手记', tags: ['城市'] }),
});
describe('后台快速查找', () => {
  it('分词查找，兼容全角与大小写', () => {
    const links = [{ title: '分类与标签', href: '/admin/taxonomy/', note: '内容管理' }];
    expect(matchQuickLinks(links, '内容 标签')).toEqual(links);
    expect(matchQuickLinks(links, '内容 装帧')).toEqual([]);
    const item = make('desk', 'AI 手账');
    expect(quickPosts([item], new Map(), '城市 Ａｉ').total).toBe(1);
  });
  it('精确匹配优先，限制响应条数且不返回正文', () => {
    const posts = Array.from({ length: 16 }, (_, i) => make('note-' + i, '山间 ' + i, i + 1));
    const result = quickPosts([...posts, make('special', '山间')], new Map(), '山间');
    expect(result.total).toBe(17);
    expect(result.items).toHaveLength(8);
    expect(result.items[0].href).toBe('/admin/posts/special/');
    expect(result.items[1].title).toBe('山间 15');
    expect(JSON.stringify(result)).not.toContain('草稿正文');
  });
  it('改稿可按新旧标题查找，指向同一编辑入口', () => {
    const post = make('example', '旧名');
    const edits = new Map([[post.id, { data: make('example', '新名').data, conflict: false }]]);
    for (const title of ['旧名', '新名']) {
      const result = quickPosts([post], edits, title);
      expect(result.items[0]).toEqual({ title: '新名', href: '/admin/posts/example/', note: '手记 · 改稿' });
    }
    expect(quickPosts([post], edits, '  ').items).toEqual([]);
  });
});

const look = { tone: 'dai', trim: 'diamond', heightKind: 'tall', widthKind: 'slim' } as const;
describe('复用单册装帧', () => {
  it('批次去重，保留封面、姿态、锁定书和来源，支持返回分类规则', () => {
    const books: Record<string, ShelfBookConfig> = {
      from: { tone: 'dai' }, keep: { locked: { heightPct: 80, widthUnits: 50, tone: 'xuan', trim: 'plain' } },
      to: { cover: { src: '/uploads/cover.jpg' }, tilt: 'flat' },
    };
    const original = structuredClone(books);
    const result = copyBinding(books, 'from', look, ['from', 'to', 'keep', 'to', 'new-book'], true);
    expect(result.count).toBe(2);
    expect(result.books.to).toEqual({ ...books.to, tone: 'dai', trim: 'diamond', height: 'tall', width: 'slim' });
    expect(books).toEqual(original);
    expect(followRules(result.books, ['to', 'keep', 'new-book'])).toEqual(original);
    expect(copyBinding(result.books, 'from', look, ['to'], true).count).toBe(0);
  });
  it('可以只复制纸色和纹饰', () => {
    const result = copyBinding({ to: { width: 'thick' } }, 'from', look, ['to'], false);
    expect(result.books.to).toEqual({ width: 'thick', tone: 'dai', trim: 'diamond' });
  });
});
