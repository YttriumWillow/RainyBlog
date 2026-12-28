import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postSchema } from '../src/lib/content/schema';
import {
  checkFileName,
  defaultFileName,
  deletePost,
  savePost,
  serializePost,
  slugify,
  togglePostDraft,
} from '../src/lib/content/write';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'blog-write-'));
  process.env.BLOG_POSTS_DIR = dir;
});

afterEach(async () => {
  delete process.env.BLOG_POSTS_DIR;
  await rm(dir, { recursive: true, force: true });
});

const data = (overrides: Record<string, unknown> = {}) =>
  postSchema.parse({ title: '标题', date: '2026-12-04', category: '技术', ...overrides });

describe('文件名', () => {
  it('只允许小写字母、数字、连字符、下划线，且以字母或数字开头', () => {
    expect(checkFileName('2026-12-04-hello')).toBeNull();
    expect(checkFileName('demo_01')).toBeNull();
    expect(checkFileName('Demo')).not.toBeNull();
    expect(checkFileName('-abc')).not.toBeNull();
    expect(checkFileName('../etc/passwd')).not.toBeNull();
    expect(checkFileName('a b')).not.toBeNull();
  });

  it('slug：拉丁字母数字转小写连字符；中文标题退回随机名', () => {
    expect(slugify('Hello World 2026')).toBe('hello-world-2026');
    expect(slugify('线性代数')).toMatch(/^post-[0-9a-f]{8}$/);
    expect(defaultFileName('Hello World', new Date('2026-12-04T00:00:00Z'))).toBe('2026-12-04-hello-world');
  });
});

describe('序列化成文件内容', () => {
  it('日期写成 YYYY-MM-DD 字符串，没写的字段不出现', () => {
    const text = serializePost(data({ tags: ['数学', '笔记'] }), '  正文  ');
    expect(text.startsWith('---\ntitle: 标题\ndate: 2026-12-04\ncategory: 技术\ntags:\n')).toBe(true);
    expect(text).not.toContain('description');
    expect(text).not.toContain('draft');
    // Markdown 行缩进和末尾两个空格有语义，保存时只整理空行。
    expect(text.endsWith('---\n\n  正文  \n')).toBe(true);
    expect(serializePost(data(), '\n    code\r\n\r\n').endsWith('---\n\n    code\n')).toBe(true);
  });

  it('摘要、草稿、book 写了才输出', () => {
    const text = serializePost(
      data({ description: '摘要', draft: true, book: { height: 0.8, flat: true } }),
      '正文',
    );
    expect(text).toContain('description: 摘要');
    expect(text).toContain('draft: true');
    expect(text).toContain('book:');
    expect(text).toContain('height: 0.8');
  });
});

describe('保存与删除', () => {
  it('新建：按给的文件名写文件；重名要拒绝', async () => {
    const saved = await savePost({ data: data(), body: '正文', fileName: 'my-post' });
    expect(saved.id).toBe('my-post');
    expect(await readFile(path.join(dir, 'my-post.md'), 'utf8')).toContain('title: 标题');

    await expect(savePost({ data: data(), body: '正文', fileName: 'my-post' })).rejects.toThrow(/已经有一篇/);
  });

  it('新建：不给文件名就按"日期-标题"生成', async () => {
    const saved = await savePost({ data: data({ title: 'Hello World' }), body: '正文' });
    expect(saved.id).toBe('2026-12-04-hello-world');
  });

  it('编辑：文件名不变，内容整体替换', async () => {
    await savePost({ data: data(), body: '旧正文', fileName: 'my-post' });
    await savePost({ data: data({ title: '新标题' }), body: '新正文' }, { id: 'my-post' });
    const text = await readFile(path.join(dir, 'my-post.md'), 'utf8');
    expect(text).toContain('title: 新标题');
    expect(text).toContain('新正文');
    expect(text).not.toContain('旧正文');
  });

  it('删除：路径穿越的文件名被拒绝', async () => {
    await expect(deletePost('../../etc/passwd')).rejects.toThrow();
  });

  it('保留未知 frontmatter 字段与用户原始 Markdown，并统一 CRLF 换行', async () => {
    const serialized = serializePost(
      data({ title: '自定义字段' }),
      '第一段\r\n\r\n---\r\n\r\n第二段',
      { cover: '/uploads/cover.png', math: true, updated: '2026-12-10' },
    );
    expect(serialized).toContain('cover: /uploads/cover.png');
    expect(serialized).toContain('math: true');
    expect(serialized).toContain('updated: 2026-12-10');
    expect(serialized).not.toContain('\r\n');

    // 先写入含未知字段与特殊缩进/分隔线的手工 Markdown
    const rawOriginal = [
      '---',
      'title: 原生文章',
      'date: 2026-12-04',
      'category: 技术',
      'cover: /uploads/hero.png',
      'abbrlink: 9527',
      'updated: 2026-12-10',
      '---',
      '',
      '    const indentedCode = 1;',
      '',
      '---',
      '',
      '末尾保留两格空格  ',
      '',
    ].join('\n');
    const filePath = path.join(dir, 'custom-post.md');
    await writeFile(filePath, rawOriginal, 'utf8');

    // 切换草稿状态：未知 frontmatter 与用户正文必须一字不改地保留
    const toggled = await togglePostDraft('custom-post');
    expect(toggled.draft).toBe(true);
    const afterToggle = await readFile(filePath, 'utf8');
    expect(afterToggle).toContain('draft: true');
    expect(afterToggle).toContain('cover: /uploads/hero.png');
    expect(afterToggle).toContain('abbrlink: 9527');
    expect(afterToggle).toContain('updated: 2026-12-10');
    expect(afterToggle).toContain('    const indentedCode = 1;\n\n---\n\n末尾保留两格空格  \n');

    // 通过 savePost 编辑并保存：同样保留未知字段并生成快照
    await savePost({ data: data({ title: '改后标题' }), body: '新正文' }, { id: 'custom-post' });
    const afterSave = await readFile(filePath, 'utf8');
    expect(afterSave).toContain('title: 改后标题');
    expect(afterSave).toContain('cover: /uploads/hero.png');
    expect(afterSave).toContain('abbrlink: 9527');
    expect(existsSync(path.join(dir, '.history', 'snapshots', 'custom-post'))).toBe(true);
  });
});
