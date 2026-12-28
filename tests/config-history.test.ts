import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultShelfDisplayConfig, loadShelfDisplayConfig, shelfDisplayRevision, updateShelfDisplayConfig,
} from '../src/lib/archive-wall/config';
import { listConfigSnapshots, readConfigSnapshot } from '../src/lib/config-history';
import { galleryPath, historyRootDir, shelfDisplayPath } from '../src/lib/content/paths';
import { readGallery, saveGallery } from '../src/lib/gallery';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'config-history-'));
  vi.stubEnv('CONTENT_DIR', root);
  vi.stubEnv('BLOG_SHELF_DISPLAY', '');
  vi.stubEnv('BLOG_POSTS_DIR', '');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('陈列历史与并发保存', () => {
  it('两个标签页使用同一版本时仅允许一次写入，恢复前备份当前值', async () => {
    const initial = (await loadShelfDisplayConfig()).config;
    const revision = shelfDisplayRevision(initial);
    const first = { books: { a: { tone: 'dai' } }, decors: [] };
    const second = { books: { b: { tone: 'dai' } }, decors: [] };
    const results = await Promise.all([
      updateShelfDisplayConfig(first, revision), updateShelfDisplayConfig(second, revision),
    ]);
    expect(results[0]).toHaveProperty('revision');
    expect(results[1]).toMatchObject({ status: 409 });
    const [entry] = await listConfigSnapshots('shelf-display');
    expect((await readConfigSnapshot('shelf-display', entry.id)).value).toEqual(initial);
    const current = (await loadShelfDisplayConfig()).config;
    const restored = await updateShelfDisplayConfig(null, shelfDisplayRevision(current), entry.id);
    expect(restored).toMatchObject({ config: initial });
    const history = await listConfigSnapshots('shelf-display');
    expect(history).toHaveLength(2);
    const backup = history.find(s => s.reason === 'restore')!;
    expect((await readConfigSnapshot('shelf-display', backup.id)).value).toEqual(current);
    expect(historyRootDir()).toBe(path.join(root, '.history'));
    expect(JSON.parse(await readFile(shelfDisplayPath(), 'utf8'))).toEqual(initial);
  });

  it('损坏的配置与无效历史编号不会覆盖现有文件', async () => {
    await writeFile(shelfDisplayPath(), '{broken');
    const result = await updateShelfDisplayConfig(createDefaultShelfDisplayConfig(), 'anything');
    expect(result).toMatchObject({ status: 409 });
    expect(await readFile(shelfDisplayPath(), 'utf8')).toBe('{broken');
    expect(await listConfigSnapshots('shelf-display')).toEqual([]);
    await expect(readConfigSnapshot('shelf-display', '../secret')).rejects.toThrow();
  });

  it('备份保留旧版本中当前程序尚未识别的字段', async () => {
    const legacy = { books: {}, decors: [], futureOption: { enabled: true } };
    await writeFile(shelfDisplayPath(), JSON.stringify(legacy));
    const current = (await loadShelfDisplayConfig()).config;
    await updateShelfDisplayConfig({ books: {}, decors: [] }, shelfDisplayRevision(current));
    const [entry] = await listConfigSnapshots('shelf-display');
    expect((await readConfigSnapshot('shelf-display', entry.id)).value).toEqual(legacy);
  });
});

describe('画廊历史', () => {
  it('保存和恢复均备份旧值，拒绝过期版本', async () => {
    const initial = await readGallery();
    const items = [{ src: '/gallery/cma-103244.jpg', title: '山', caption: '', featured: true }];
    const saved = await saveGallery({ revision: initial.revision, items });
    expect(saved).toHaveProperty('revision');
    expect(await saveGallery({ revision: initial.revision, items: [] })).toMatchObject({ status: 409 });
    const [entry] = await listConfigSnapshots('gallery');
    const current = await readGallery();
    expect(await saveGallery({ revision: current.revision, items: [] }, entry.id)).toMatchObject({ items: [] });
    const backup = (await listConfigSnapshots('gallery')).find(s => s.reason === 'restore')!;
    expect((await readConfigSnapshot('gallery', backup.id)).value).toEqual({ items });
    expect(JSON.parse(await readFile(galleryPath(), 'utf8'))).toEqual({ items: [] });
  });
});
