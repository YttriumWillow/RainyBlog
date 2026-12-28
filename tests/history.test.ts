import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateToContentDir } from '../scripts/migrate-to-content-dir.mjs';
import { runSnapshot } from '../scripts/snapshot.mjs';
import { defaultSite, loadSiteConfig, resetSiteCache } from '../src/data/site';
import {
  createSnapshot,
  listSnapshots,
  listTrash,
  MAX_SNAPSHOTS_PER_POST,
  purgeTrash,
  readSnapshot,
  readTrash,
  restoreFromTrash,
  restoreSnapshot,
} from '../src/lib/content/history';
import {
  featuredConfigPath,
  historyDir,
  postsDir,
  resolveContentDir,
  siteConfigPath,
  trashDir,
  uploadsDir,
} from '../src/lib/content/paths';
import { loadPosts, resetPostCache } from '../src/lib/content/posts';
import { postSchema } from '../src/lib/content/schema';
import { deletePost, savePost } from '../src/lib/content/write';

let contentRoot: string;

const makePostData = (overrides: Record<string, unknown> = {}) =>
  postSchema.parse({ title: '测试文章', date: '2026-12-16', category: '技术', ...overrides });

beforeEach(async () => {
  contentRoot = await mkdtemp(path.join(os.tmpdir(), 'blog-history-'));
  process.env.CONTENT_DIR = contentRoot;
  delete process.env.BLOG_POSTS_DIR;
  delete process.env.BLOG_UPLOADS_DIR;
  resetPostCache();
  resetSiteCache();
});

afterEach(async () => {
  delete process.env.CONTENT_DIR;
  delete process.env.BLOG_POSTS_DIR;
  delete process.env.BLOG_UPLOADS_DIR;
  resetPostCache();
  resetSiteCache();
  await rm(contentRoot, { recursive: true, force: true });
});

describe('路径解耦（paths.ts）与站点配置（site.ts）', () => {
  it('设置 CONTENT_DIR 时，所有路径都指向 CONTENT_DIR 下', () => {
    expect(resolveContentDir()).toBe(path.normalize(contentRoot));
    expect(postsDir()).toBe(path.join(contentRoot, 'posts'));
    expect(uploadsDir()).toBe(path.join(contentRoot, 'uploads'));
    expect(siteConfigPath()).toBe(path.join(contentRoot, 'site.json'));
    expect(featuredConfigPath()).toBe(path.join(contentRoot, 'featured.json'));
    expect(historyDir()).toBe(path.join(contentRoot, '.history', 'snapshots'));
    expect(trashDir()).toBe(path.join(contentRoot, '.history', 'trash'));
  });

  it('未设置 CONTENT_DIR 时，回退到仓库内默认路径', () => {
    delete process.env.CONTENT_DIR;
    const cwd = process.cwd();
    expect(resolveContentDir()).toBeNull();
    expect(postsDir()).toBe(path.join(cwd, 'src', 'content', 'posts'));
    expect(uploadsDir()).toBe(path.join(cwd, 'uploads'));
    expect(siteConfigPath()).toBe(path.join(cwd, 'src', 'data', 'site.json'));
    expect(featuredConfigPath()).toBe(path.join(cwd, 'src', 'data', 'featured.json'));
    expect(historyDir()).toBe(path.join(cwd, '.history', 'snapshots'));
    expect(trashDir()).toBe(path.join(cwd, '.history', 'trash'));
  });

  it('相对路径 CONTENT_DIR 会基于 cwd 解析为绝对路径', () => {
    process.env.CONTENT_DIR = 'my-content';
    expect(resolveContentDir()).toBe(path.resolve(process.cwd(), 'my-content'));
    expect(postsDir()).toBe(path.join(path.resolve(process.cwd(), 'my-content'), 'posts'));
  });

  it('site.json 存在时与默认配置合并；损坏或缺失时安全回退', async () => {
    expect(await loadSiteConfig()).toEqual(defaultSite);

    await writeFile(
      siteConfigPath(),
      JSON.stringify({ title: '我的书房', author: '墨客', links: { github: 'https://github.com/test' } }),
      'utf8',
    );
    const loaded = await loadSiteConfig();
    expect(loaded.title).toBe('我的书房');
    expect(loaded.author).toBe('墨客');
    expect(loaded.links.github).toBe('https://github.com/test');
    expect(loaded.nav).toEqual(defaultSite.nav);

    await writeFile(siteConfigPath(), JSON.stringify({
      title: 'NewBlog', tagline: '一座线稿书架',
      nav: [{ label: '归档', href: '/archive/' }, { label: '标签', href: '/tags/' }],
    }), 'utf8');
    resetSiteCache();
    expect(await loadSiteConfig()).toMatchObject({
      title: 'Rainy Blog', tagline: '', nav: [{ label: '归档', href: '/archive/' }],
    });

    await writeFile(siteConfigPath(), '{broken-json', 'utf8');
    expect(await loadSiteConfig()).toEqual(defaultSite);
  });
});

describe('文章快照（snapshots）', () => {
  it('createSnapshot / listSnapshots / readSnapshot / restoreSnapshot 完整闭环，还原前自动备份当前版本', async () => {
    await savePost({ data: makePostData({ title: 'v1' }), body: '第一版正文', fileName: 'alpha' });
    const snap1 = await createSnapshot('alpha', 'manual');
    expect(snap1).not.toBeNull();
    expect(snap1!.reason).toBe('manual');

    // 覆盖保存自动触发 save 快照
    await savePost({ data: makePostData({ title: 'v2' }), body: '第二版正文' }, { id: 'alpha' });
    const listAfterSave = await listSnapshots('alpha');
    expect(listAfterSave).toHaveLength(2);
    expect(listAfterSave[0].reason).toBe('save');
    expect(listAfterSave[1].reason).toBe('manual');

    const detail = await readSnapshot('alpha', snap1!.id);
    expect(detail.content).toContain('第一版正文');

    // 还原到 v1：当前 v2 会先被快照成 before-restore
    await restoreSnapshot('alpha', snap1!.id);
    const current = await readFile(path.join(postsDir(), 'alpha.md'), 'utf8');
    expect(current).toContain('第一版正文');

    const listAfterRestore = await listSnapshots('alpha');
    expect(listAfterRestore).toHaveLength(3);
    expect(listAfterRestore[0].reason).toBe('before-restore');
    const backup = await readSnapshot('alpha', listAfterRestore[0].id);
    expect(backup.content).toContain('第二版正文');
  });

  it('文章不存在时 createSnapshot 返回 null', async () => {
    expect(await createSnapshot('not-exists', 'manual')).toBeNull();
  });

  it('每篇文章最多保留最近 30 份快照，自动淘汰最早的', async () => {
    await savePost({ data: makePostData({ title: '滚动测试' }), body: 'v0', fileName: 'rolling' });
    const total = MAX_SNAPSHOTS_PER_POST + 3;
    for (let i = 1; i <= total; i++) {
      await writeFile(path.join(postsDir(), 'rolling.md'), `---\ntitle: v${i}\ndate: 2026-12-16\ncategory: 技术\n---\n\n内容 ${i}\n`);
      await createSnapshot('rolling', `r-${i}`);
    }
    const list = await listSnapshots('rolling');
    expect(list).toHaveLength(MAX_SNAPSHOTS_PER_POST);
    expect(list[0].reason).toBe(`r-${total}`);
    expect(list[list.length - 1].reason).toBe('r-4');
  });

  it('拒绝快照和回收站里的路径穿越参数', async () => {
    await expect(listSnapshots('../etc')).rejects.toThrow();
    await expect(readSnapshot('alpha', '../secret.md')).rejects.toThrow();
    await expect(restoreFromTrash('../secret.md')).rejects.toThrow();
    await expect(purgeTrash('..\\secret.md')).rejects.toThrow();
  });
});

describe('软删除与回收站（trash）', () => {
  it('deletePost 软删除进 .history/trash/，支持预览、一键恢复与彻底删除', async () => {
    await savePost({ data: makePostData({ title: '待删文章' }), body: '回收站正文', fileName: 'soft-del' });
    const trashPath = await deletePost('soft-del');

    expect(existsSync(path.join(postsDir(), 'soft-del.md'))).toBe(false);
    expect(existsSync(trashPath)).toBe(true);
    expect((await loadPosts({ drafts: true })).map((p) => p.id)).toEqual([]);

    // 删除前应自动留下 before-delete 快照
    const snaps = await listSnapshots('soft-del');
    expect(snaps).toHaveLength(1);
    expect(snaps[0].reason).toBe('before-delete');

    const trash = await listTrash();
    expect(trash).toHaveLength(1);
    expect(trash[0].slug).toBe('soft-del');
    expect(trash[0].title).toBe('待删文章');

    const trashDetail = await readTrash(trash[0].id);
    expect(trashDetail.content).toContain('回收站正文');

    // 一键恢复
    const restored = await restoreFromTrash(trash[0].id);
    expect(restored.slug).toBe('soft-del');
    expect(existsSync(path.join(postsDir(), 'soft-del.md'))).toBe(true);
    expect(await listTrash()).toHaveLength(0);

    // 再次删除后彻底清除
    await deletePost('soft-del');
    const trash2 = await listTrash();
    expect(trash2).toHaveLength(1);
    await purgeTrash(trash2[0].id);
    expect(await listTrash()).toHaveLength(0);
    expect(existsSync(trash2[0].filePath)).toBe(false);
  });

  it('恢复时若同名文章已存在，会先给现有版本建快照再恢复', async () => {
    await savePost({ data: makePostData({ title: '旧版' }), body: '旧正文', fileName: 'dup-slug' });
    await deletePost('dup-slug');
    const [trashed] = await listTrash();

    await savePost({ data: makePostData({ title: '新版' }), body: '新正文', fileName: 'dup-slug' });
    await restoreFromTrash(trashed.id);

    const content = await readFile(path.join(postsDir(), 'dup-slug.md'), 'utf8');
    expect(content).toContain('旧正文');
    const snaps = await listSnapshots('dup-slug');
    expect(snaps.some((s) => s.reason === 'before-restore')).toBe(true);
  });
});

describe('CLI 脚本：snapshot.mjs 与 migrate-to-content-dir.mjs', () => {
  it('snapshot.mjs 只为新增或内容变化的文章创建快照', async () => {
    await savePost({ data: makePostData({ title: 'A' }), body: '内容 A', fileName: 'post-a' });
    await savePost({ data: makePostData({ title: 'B' }), body: '内容 B', fileName: 'post-b' });

    const first = await runSnapshot({ env: { CONTENT_DIR: contentRoot } });
    expect(first.total).toBe(2);
    expect(first.created).toHaveLength(2);
    expect(first.unchanged).toBe(0);

    // 未改动再跑一次：0 新建，2 未变化
    const second = await runSnapshot({ env: { CONTENT_DIR: contentRoot } });
    expect(second.created).toHaveLength(0);
    expect(second.unchanged).toBe(2);

    // 修改 post-a：仅新建 1 份快照
    await writeFile(path.join(postsDir(), 'post-a.md'), '---\ntitle: A\ndate: 2026-12-16\ncategory: 技术\n---\n\n内容 A 已更新\n');
    const third = await runSnapshot({ env: { CONTENT_DIR: contentRoot } });
    expect(third.created.map((c: { slug: string }) => c.slug)).toEqual(['post-a']);
    expect(third.unchanged).toBe(1);
  });

  it('migrate-to-content-dir.mjs 安全复制文章与上传目录且默认不覆盖已有文件', async () => {
    const fakeRepo = await mkdtemp(path.join(os.tmpdir(), 'blog-repo-'));
    try {
      await mkdir(path.join(fakeRepo, 'src', 'content', 'posts'), { recursive: true });
      await mkdir(path.join(fakeRepo, 'uploads', 'previews'), { recursive: true });
      await mkdir(path.join(fakeRepo, 'src', 'data'), { recursive: true });
      await writeFile(path.join(fakeRepo, 'src', 'data', 'gallery.json'), '{"items":[]}');
      await writeFile(path.join(fakeRepo, 'src', 'data', 'shelf-display.json'), '{"books":{}}');
      await writeFile(path.join(fakeRepo, 'uploads', 'previews', 'img.png.webp'), 'preview');
      await writeFile(path.join(fakeRepo, 'src', 'content', 'posts', 'a.md'), '---\ntitle: 源\n---\n正文\n');
      await writeFile(path.join(fakeRepo, 'uploads', 'img.png'), 'png-data');

      const first = await migrateToContentDir({ repoRoot: fakeRepo, target: contentRoot });
      expect(first.posts.copied).toEqual(['a.md']);
      expect(first.uploads.copied).toEqual(['img.png']);
      expect(first.previews.copied).toEqual(['img.png.webp']);
      expect(first.configs.copied).toEqual(['gallery.json', 'shelf-display.json']);
      expect(first.siteAction).toBe('initialized');

      // 目标文件修改后再次迁移（不带 force）：不会覆盖
      await writeFile(path.join(contentRoot, 'posts', 'a.md'), '本地已修改');
      const second = await migrateToContentDir({ repoRoot: fakeRepo, target: contentRoot });
      expect(second.posts.skipped).toEqual(['a.md']);
      expect(second.configs.skipped).toEqual(['gallery.json', 'shelf-display.json']);
      expect(await readFile(path.join(contentRoot, 'posts', 'a.md'), 'utf8')).toBe('本地已修改');
    } finally {
      await rm(fakeRepo, { recursive: true, force: true });
    }
  });
});
