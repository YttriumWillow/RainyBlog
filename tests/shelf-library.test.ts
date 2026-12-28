import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadShelfLayout, resetShelfCache, shelfLayoutPath } from '../src/data/shelf';
import {
  createDefaultShelfDisplayConfig, loadShelfDisplayConfig, resetShelfDisplayCache, saveShelfDisplayConfig,
  type ShelfDisplayConfig,
} from '../src/lib/archive-wall/config';
import { arrangeLibrary, flatSpine, makeScene, type ShelfEntry, type ShelfSource } from '../src/lib/archive-wall/library';
import { runs, spineType, titleColumns } from '../src/lib/archive-wall/lettering';
import { BOARD_THICKNESS, TIER_HEIGHT } from '../src/lib/archive-wall/path';
import { restPose } from '../src/lib/archive-wall/scene3d';
import { loadLibrary } from '../src/lib/archive-wall/source';
import type { Post } from '../src/lib/posts';

function entries(count: number, category = '新分类'): ShelfEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${category}-${i}`, title: `第 ${i + 1} 本`, category,
    date: new Date(Date.UTC(2026, 10, 25 - i)).toISOString().slice(0, 10), words: i * 400 + 50,
  }));
}

function arrange(list: ShelfEntry[], settings: Partial<ShelfDisplayConfig> = {}, legacy: Partial<ShelfSource> = {}) {
  return arrangeLibrary({ entries: list, order: {}, categories: [], ...legacy },
    { books: {}, decors: [], ...settings });
}

const titles = (list: ReturnType<typeof arrange>) => list.bays.flatMap(bay => bay.volumes.map(v => v.entry.title));

describe('首页和编辑器的公共书目', () => {
  it.each([0, 1, 5, 6, 9, 17, 251])('%i 篇文章自动均分，每本恰好一次', (size) => {
    const list = entries(size);
    const result = arrange(list, createDefaultShelfDisplayConfig());
    const model = makeScene(result.bays);
    expect(model.bays).toHaveLength(Math.ceil(size / 5));
    expect(model.bays.flatMap(b => b.labels.map(l => l.id))).toEqual(list.map(e => e.id));
    for (const [i, bay] of model.bays.entries()) {
      expect(bay.books.length).toBeGreaterThanOrEqual(Math.floor(size / model.bays.length));
      expect(bay.books.length).toBeLessThanOrEqual(5);
      expect(bay.w).toBe(result.bays[i].layout.width);
      expect(bay.decors).toHaveLength(1);
      expect(bay.bayKey).toBe(`新分类#${i + 1}`);
    }
  });

  it('分类来自文章，旧格名、重复排序和删掉的文章不会占位', () => {
    const list = entries(4, '技术');
    list[2] = { ...list[2], category: '摄影' };
    const layout = arrange(list, {
      categories: ['已删除', '摄影', '技术'],
      order: { 技术: ['技术-2', '已删除', '技术-3', '技术-3', '技术-0'] },
      books: { '技术-2': { tone: 'jiang' } },
    }, { categories: ['技术', '旧格'], order: { 技术: ['技术-2', '技术-1'] } });
    expect(layout.categories).toEqual(['摄影', '技术']);
    expect(titles(layout)).toEqual(['第 3 本', '第 4 本', '第 1 本', '第 2 本']);
    expect(layout.bays[0].volumes[0].visual.tone).toBe('jiang');
    expect(layout.bays[1].count).toBe(3);
  });

  it('自动排序持续接纳新文章，手排只影响它所在的分类', () => {
    const list = entries(11, '笔记').reverse();
    const legacy = { order: { 笔记: ['笔记-3'] } };
    expect(titles(arrange(list, {}, legacy))[0]).toBe('第 4 本');
    expect(titles(arrange(list, { sort: { 笔记: 'title' } }, legacy))).toEqual(entries(11, '笔记').map(e => e.title));
    expect(titles(arrange(list, { sort: { 笔记: 'date' } }, legacy))[0]).toBe('第 1 本');
    expect(titles(arrange(list, { sort: { 笔记: 'words' } }, legacy))[0]).toBe('第 11 本');
  });

  it('手动摆件、明确留空和自动布置互不干扰，旧陈列没有自动开关时保持留白', () => {
    const list = entries(13);
    const layout = arrange(list, {
      autoDecor: true, quietBays: ['新分类#2'],
      decors: [{ bayKey: '新分类#1', kind: 'camera', position: 'left', id: 'one' }],
    });
    expect(layout.bays.map(b => b.ornaments.length)).toEqual([1, 0, 1]);
    expect(layout.bays.map(b => b.auto)).toEqual([false, false, true]);
    expect(layout.bays[0].ornaments[0].kind).toBe('camera');
    expect(arrange(list).bays.every(b => !b.ornaments.length)).toBe(true);
  });

  it('平放、斜靠、直立和书挡共享落点，横排标题不会跟着书脊转倒', () => {
    const list = entries(5);
    const books = Object.fromEntries((['flat', 'left', 'right', 'flat', 'none'] as const)
      .map((tilt, i) => [list[i].id, { tilt }]));
    const { layout } = arrange(list, { books, autoDecor: true }).bays[0];
    const intervals = [...layout.bookends, ...layout.books, ...layout.decors].sort((a, b) => a.x - b.x);
    let end = 0;
    for (const item of intervals) {
      expect(item.x).toBeGreaterThanOrEqual(end - 1e-7);
      end = item.x + item.width;
    }
    expect(end).toBeLessThanOrEqual(layout.width - BOARD_THICKNESS);
    for (const book of layout.books) {
      const { angle, y } = restPose(book);
      const half = (book.widthUnits * Math.abs(Math.sin(angle)) + book.height * Math.cos(angle)) / 2;
      expect(y - half).toBeCloseTo(0);
      expect(y + half).toBeLessThan(TIER_HEIGHT - BOARD_THICKNESS);
      if (book.tilt === 'flat') {
        expect(book.width).toBeCloseTo(book.height);
        const spine = flatSpine(book, layout, '很长很长的书名也要横向排在同一条书脊上', true);
        expect(spine.style).toContain('rotate(-90deg)');
        expect(spine.columns).toHaveLength(1);
      }
    }
  });

  it('竖排保留完整英文单词，长标题在副标题前换列', () => {
    expect(runs('Three.js 线稿')).toEqual(['Three.js', ' ', '线', '稿']);
    expect(titleColumns('线性代数笔记：特征值与特征向量', 11))
      .toEqual(['线性代数笔记：', '特征值与特征向量']);
    expect(spineType('故乡', 44, 244, false, false).columns).toEqual(['故乡']);
    expect(titleColumns('Supercalifragilistic', 8)).toEqual(['Supercalifragilistic']);
  });
});

describe('新旧陈列与文章元数据共存', () => {
  const folders: string[] = [];

  async function folder() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'shelf-source-'));
    folders.push(root);
    vi.stubEnv('CONTENT_DIR', root);
    vi.stubEnv('BLOG_SHELF_LAYOUT', '');
    vi.stubEnv('BLOG_SHELF_DISPLAY', '');
    return root;
  }

  afterEach(async () => {
    resetShelfDisplayCache();
    resetShelfCache();
    vi.unstubAllEnvs();
    for (const root of folders.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it('换内容目录时，即使旧版文件大小和时间相同也不串用顺序', async () => {
    for (const id of ['a', 'b']) {
      const root = await folder();
      expect(shelfLayoutPath()).toBe(path.join(root, 'shelf-layout.json'));
      await writeFile(shelfLayoutPath(), JSON.stringify({ order: { cells: [id] } }));
      await utimes(shelfLayoutPath(), 1_500_000_000, 1_500_000_000);
      expect((await loadShelfLayout()).layout.order?.cells).toEqual([id]);
    }
  });

  it('兼容初版的分类次序和绑线，文章覆盖初版姿态，后台单项设置优先', async () => {
    await folder();
    await writeFile(shelfLayoutPath(), JSON.stringify({
      structure: { rows: [{ cells: [{ id: 'old', category: '摄影' }, { id: 'new', category: '技术' }] }] },
      order: { old: ['shot'] },
      books: { shot: { pose: 'flat', band: true, height: .68, thickness: 2.2 } },
    }));
    const post: Post = {
      id: 'shot', filePath: 'local/shot.md', size: 10, mtimeMs: 0, body: '正文',
      data: { title: '摄影笔记', date: new Date('2026-12-10'), category: '摄影', tags: [], draft: false,
        book: { lean: true } },
    };
    const { source, config } = await loadLibrary([post]);
    expect(source.categories).toEqual(['摄影', '技术']);
    expect(source.order).toEqual({ 摄影: ['shot'], 技术: [] });
    const item = arrangeLibrary(source, config).bays[0].volumes[0].visual;
    expect(item).toMatchObject({ tilt: 'left', heightPct: 68, band: true });
    expect(item.widthUnits).toBeCloseTo(48.4);
    config.books.shot = { tilt: 'none', height: 'tall' };
    const { bays } = arrangeLibrary(source, config);
    expect(bays[0].volumes[0].visual).toMatchObject({ tilt: 'none', heightPct: 90, band: true });
    expect(JSON.stringify(makeScene(bays))).not.toContain('local/shot.md');
  });

  it('已保存的分类、分格和书脊配置重新加载后仍然一致', async () => {
    await folder();
    const saved = await saveShelfDisplayConfig({
      books: { test: { tilt: 'flat', tone: 'jiang' } }, decors: [], autoDecor: true,
      quietBays: ['其他#1', '其他#1'], categories: ['摄影', '技术', '摄影'],
      sort: { 摄影: 'date', 生活: 'words' }, order: { 技术: ['a', 'b', 'a'] },
    });
    expect(saved.categories).toEqual(['摄影', '技术']);
    expect(saved.quietBays).toEqual(['其他#1']);
    expect(saved.order?.技术).toEqual(['a', 'b']);
    expect((await loadShelfDisplayConfig()).config).toEqual(saved);
    await expect(saveShelfDisplayConfig({ sort: { 摄影: 'wrong' } })).rejects.toThrow();
    expect((await loadShelfDisplayConfig()).config).toEqual(saved);
  });
});
