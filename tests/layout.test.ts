import { describe, expect, it } from 'vitest';
import { buildShelf } from '../src/lib/shelf/layout';
import type { PostInput, ShelfConfig, ShelfModel } from '../src/lib/shelf/types';

const config = (layout?: ShelfConfig['layout']): ShelfConfig => ({
  rows: [
    {
      h: 20,
      cells: [
        { id: 'tech', category: '技术', min: 20, max: 80 },
        { id: 'essay', category: '随笔', min: 20, max: 80 },
      ],
    },
    { h: 20, cells: [{ id: 'other', category: '其他', min: 20, max: 80, fallback: true }] },
  ],
  niche: { id: 'plant', decor: 'plant', w: 22 },
  slants: [],
  emptyBay: { width: 28, count: 2 },
  book: {
    minThickness: 2,
    maxThickness: 4.6,
    wordsPerUnit: 1400,
    height: [0.6, 0.96],
    // 关掉随机摆法，测试只关心归属和顺序
    leanChance: 0,
    stackChance: 0,
    bandChance: 0,
  },
  decor: { fillers: [], idle: { kinds: [], chance: 0 } },
  depth: 13,
  frame: 1.1,
  board: 0.8,
  leg: 3.2,
  tilt: { yaw: -28, pitch: 17 },
  viewHeight: 38,
  layout,
});

const post = (id: string, category: string, date: string, book?: PostInput['book']): PostInput => ({
  id,
  title: id,
  url: '/posts/' + id + '/',
  category,
  date,
  words: 100,
  tags: [],
  book,
});

const cellOf = (model: ShelfModel, id: string) =>
  model.compartments.find((cell) => cell.books.some((b) => b.id === id))?.id;
const booksIn = (model: ShelfModel, cellId: string) =>
  model.compartments.find((cell) => cell.id === cellId)?.books.map((b) => b.id) ?? [];

describe('buildShelf：书放在哪一格只由分类决定', () => {
  it('有对应格子就进对应格子，没有的进兜底格', () => {
    const model = buildShelf(
      [post('a', '技术', '2026-12-01'), post('b', '随笔', '2026-12-02'), post('c', '冷门', '2026-12-03')],
      config(),
      { categoryUrl: (name) => '/categories/' + name + '/' },
    );
    expect(cellOf(model, 'a')).toBe('tech');
    expect(cellOf(model, 'b')).toBe('essay');
    expect(cellOf(model, 'c')).toBe('other');
  });

  it('编排里把书写到别的格子下也不影响归属', () => {
    const model = buildShelf(
      [post('a', '技术', '2026-12-01'), post('b', '随笔', '2026-12-02')],
      // a 是「技术」，但 order 里被写进了 essay
      config({ order: { essay: ['a'] } }),
      { categoryUrl: (name) => '/categories/' + name + '/' },
    );
    expect(cellOf(model, 'a')).toBe('tech');
    expect(booksIn(model, 'essay')).toEqual(['b']);
  });
});

describe('buildShelf：order 只管格内顺序', () => {
  it('排好序的在前，没排的按日期倒序跟在后面', () => {
    const model = buildShelf(
      [
        post('a', '技术', '2026-12-01'),
        post('b', '技术', '2026-12-02'),
        post('c', '技术', '2026-12-03'),
        post('d', '技术', '2026-12-04'),
      ],
      config({ order: { tech: ['c', 'a'] } }),
      { categoryUrl: (name) => '/categories/' + name + '/' },
    );
    expect(booksIn(model, 'tech')).toEqual(['c', 'a', 'd', 'b']);
  });

  it('指向别的格子或不存在的 id 直接忽略', () => {
    const model = buildShelf(
      [post('a', '技术', '2026-12-01'), post('b', '随笔', '2026-12-02')],
      config({ order: { tech: ['b', '不存在', 'a'] } }),
      { categoryUrl: (name) => '/categories/' + name + '/' },
    );
    expect(booksIn(model, 'tech')).toEqual(['a']);
    expect(booksIn(model, 'essay')).toEqual(['b']);
  });
});

describe('buildShelf：书的外观', () => {
  it('编排里的外观盖掉 frontmatter 里的写法', () => {
    const model = buildShelf(
      [post('a', '技术', '2026-12-01', { height: 0.5, thickness: 2 })],
      config({ books: { a: { height: 0.9, band: true } } }),
      { categoryUrl: (name) => '/categories/' + name + '/' },
    );
    const book = model.compartments.flatMap((cell) => cell.books)[0];
    expect(book.band).toBe(true);
    // 高度按格子净高（行高减去留给标签的空隙）换算
    expect(book.h).toBeGreaterThan(20 * 0.8);
  });
});
