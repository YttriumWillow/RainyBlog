import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPosts, resetPostCache, scanPosts } from '../src/lib/content/posts';

let dir: string;

const post = (title: string, date = '2026-12-04', extra = '') =>
  `---\ntitle: ${title}\ndate: ${date}\ncategory: 技术\n${extra}---\n\n正文：${title}\n`;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
  dir = await mkdtemp(path.join(os.tmpdir(), 'blog-posts-'));
  process.env.BLOG_POSTS_DIR = dir;
  resetPostCache();
});

afterEach(async () => {
  vi.useRealTimers();
  delete process.env.BLOG_POSTS_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe('运行时文章加载器', () => {
  it('按日期倒序返回，日期相同按文件名排；跳过 _ 开头的文件', async () => {
    await writeFile(path.join(dir, 'a.md'), post('A'));
    await writeFile(path.join(dir, 'b.md'), post('B', '2026-12-05'));
    await writeFile(path.join(dir, 'c.md'), post('C'));
    await writeFile(path.join(dir, '_template.md'), post('模板'));
    const posts = await loadPosts();
    expect(posts.map((p) => p.data.title)).toEqual(['B', 'A', 'C']);
  });

  it('新增、修改、删除文件之后，不需要重启就能看到变化', async () => {
    await writeFile(path.join(dir, 'a.md'), post('A'));
    expect((await loadPosts()).map((p) => p.data.title)).toEqual(['A']);

    // 新增
    await writeFile(path.join(dir, 'b.md'), post('B'));
    expect((await loadPosts()).map((p) => p.data.title)).toEqual(['A', 'B']);

    // 修改：内容长度变了，缓存（mtime + size）自然失效
    await writeFile(path.join(dir, 'a.md'), post('A 改过之后变长了一点'));
    expect((await loadPosts()).map((p) => p.data.title)).toEqual(['A 改过之后变长了一点', 'B']);

    // 删除
    await unlink(path.join(dir, 'b.md'));
    expect((await loadPosts()).map((p) => p.data.title)).toEqual(['A 改过之后变长了一点']);
  });

  it('读不出来的文件进 problems，其他文章照常返回', async () => {
    await writeFile(path.join(dir, 'ok.md'), post('好的'));
    // 缺 title 和 category
    await writeFile(path.join(dir, 'bad.md'), '---\ndate: 2026-12-04\n---\n\n没有标题\n');

    const { posts, problems } = await scanPosts();
    expect(posts.map((p) => p.data.title)).toEqual(['好的']);
    expect(problems.map((p) => p.file)).toEqual(['bad.md']);
    expect(problems[0].message).toContain('title');
  });

  it('草稿默认不出现，要 drafts: true 才给', async () => {
    await writeFile(path.join(dir, 'a.md'), post('A'));
    await writeFile(path.join(dir, 'b.md'), post('B', '2026-12-04', 'draft: true\n'));
    expect((await loadPosts()).map((p) => p.data.title)).toEqual(['A']);
    expect((await loadPosts({ drafts: true })).map((p) => p.data.title)).toEqual(['A', 'B']);
  });

  it('文章目录不存在时不抛错，返回空列表和一条 problem', async () => {
    process.env.BLOG_POSTS_DIR = path.join(dir, 'nope');
    const { posts, problems } = await scanPosts();
    expect(posts).toEqual([]);
    expect(problems).toHaveLength(1);
  });
});
