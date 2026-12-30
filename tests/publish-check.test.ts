import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkPublication, extractImages, localImageExists } from '../src/lib/admin/publish-check';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session';
import { postSchema } from '../src/lib/content/schema';
import { commitEdit, createArticle, readEditor } from '../src/lib/content/working';
import { POST } from '../src/pages/api/admin/publish-check';

const day = Date.parse('2032-04-01T15:59:00Z');
const origin = 'https://blog.example.test';
const data = (title: string, extra = {}) => postSchema.parse({ title, category: '笔记', date: '2032-03-01', ...extra });
const article = (id: string, title: string, extra = {}) => ({ id, data: data(title, extra) });
const base = {
  id: 'current', data: data('待发版本'),
  body: '', posts: [], origins: new Set([origin]), pages: new Set(['notes']), activeAt: day,
  imageExists: async () => true,
};

describe('发布前检查', () => {
  it('检查当前输入的摘要、头图、书封、正文图和显式卷号，跳过外站图片', async () => {
    const imageExists = vi.fn(async (pathname: string) => pathname === '/uploads/123-abcdef.jpg/');
    const draft = data('待发版本', { series: '手记', volume: 2, hero: '/uploads/123-feabcd.jpg' });
    const body = [
      '![正文](/uploads/123-abcdef.jpg/?preview=1)',
      '[参考](/posts/missing/)',
      '![同站](https://blog.example.test/gallery/missing.jpg#photo)',
      '![外链](https://cdn.example.test/never-contact.jpg)',
      '![外链](//cdn.example.test/never-contact.jpg)',
      '![数据](data:image/png;base64,abcdef)',
    ].join('\n');
    const result = await checkPublication({
      ...base, data: draft, body, cover: '/uploads/123-abcdfe.jpg', imageExists,
      posts: [article('current', '原正文', { series: '手记', volume: 2 }), article('next', '另一卷', { series: '手记', volume: 2 })],
    });
    expect(result.issues.map(({ field, line }) => [field, line])).toEqual([
      ['description', undefined], ['volume', undefined], ['body', 2],
      ['hero', undefined], ['cover', undefined], ['body', 3],
    ]);
    expect(imageExists.mock.calls.flat()).toEqual([
      '/uploads/123-feabcd.jpg', '/uploads/123-abcdfe.jpg', '/uploads/123-abcdef.jpg/', '/gallery/missing.jpg',
    ]);
  });

  it('按待发时间及可见性解析引用，避免从结果泄露其他文章的标题', async () => {
    const posts = [
      article('current', '旧标题'), article('first', '同名'), article('second', '同名'),
      article('unlisted', '仅链接标题', { visibility: 'unlisted' }),
      article('private', '私密标题', { visibility: 'private' }),
      article('draft', '草稿标题', { draft: true }),
      article('future', '预约标题', { date: '2032-04-02' }),
    ];
    const body = [
      '[[待发版本]] [[旧标题]] [[同名]]', '[[unlisted]] [仅链接](/posts/unlisted/#part)',
      '[密码](/posts/private/) [草稿](../draft/) [预约](/posts/future/)',
      '[已有页面](/p/notes/) [移除页面](/p/missing/) [外站](https://elsewhere.example.test/posts/missing/)',
    ].join('\n');
    const current = { ...base, posts, body, data: data('待发版本', { description: '摘要' }) };
    const { issues } = await checkPublication(current);
    expect(issues.map(issue => issue.reference)).toEqual([
      '旧标题', '同名', 'unlisted', '/posts/private/', '../draft/', '/posts/future/', '/p/missing/',
    ]);
    expect(issues.find(issue => issue.reference === '同名')?.message).toContain('标题重复');
    expect(JSON.stringify(issues)).not.toMatch(/草稿标题|预约标题|私密标题|仅链接标题/);
    const scheduled = await checkPublication({ ...current, activeAt: day + 60_000 });
    expect(scheduled.issues.map(issue => issue.reference)).not.toContain('/posts/future/');
  });

  it('识别 Markdown、引用式、HTML 图片及行号，跳过定义、注释和代码示例', () => {
    expect(extractImages([
      '<picture><source srcset="/small.webp 1x, /large.webp 2x"> <img src=/main.png></picture>',
      '',
      '![引用][image]',
      '',
      '[image]: /reference.png',
      '[unused]: /unused.png',
      '',
      '示例 <code><img src="/code.png"></code> `![跳过](/inline-code.png)`',
      '',
      '<!-- <img src="/comment.png"> -->',
      '',
      '```md',
      '![跳过](/fence.png)',
      '```',
    ].join('\n'))).toEqual([
      { source: '/small.webp', line: 1 }, { source: '/large.webp', line: 1 }, { source: '/main.png', line: 1 },
      { source: '/reference.png', line: 3 },
    ]);
  });

  it('检查构建静态目录中的实际文件，拒绝目录遍历和不合法的上传路径', async () => {
    expect(await localImageExists('/favicon.svg', 'public')).toBe(true);
    expect(await localImageExists('/%2e%2e/package.json', 'public')).toBe(false);
    expect(await localImageExists('/%5cpackage.json', 'public')).toBe(false);
    expect(await localImageExists('/gallery/', 'public')).toBe(false);
    expect(await localImageExists('/uploads/previews/123-abcdef.jpg.webp', 'public')).toBe(false);
  });

  it('接口要求登录且不缓存响应', async () => {
    const url = new URL('/api/admin/publish-check/', origin);
    const request = new Request(url, { method: 'POST', body: new FormData() });
    const response = await POST({ request, url } as Parameters<typeof POST>[0]);
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('预约预检采用表单中的新内容及届时生效的引用，保留正式文件和改稿', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'rainy-publish-check-'));
    vi.stubEnv('CONTENT_DIR', root);
    vi.stubEnv('BLOG_POSTS_DIR', '');
    vi.stubEnv('BLOG_UPLOADS_DIR', '');
    vi.stubEnv('SESSION_SECRET', 'fixture-secret'.repeat(4));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(day);
    try {
      await mkdir(path.join(root, 'posts'));
      await createArticle({ data: data('正式版'), body: '正式版正文', fileName: 'current',
        extra: { cover: '/uploads/123-abcdef.jpg' } });
      await commitEdit('current', (await readEditor('current')).revision,
        { data: data('已保存改稿', { draft: true }), body: '已保存改稿正文' });
      await createArticle({ data: data('引用目标旧标题'), body: '', fileName: 'target' });
      await commitEdit('target', (await readEditor('target')).revision,
        { data: data('引用目标新标题', { publishAt: '2032-04-01T16:01:00Z' }), body: '预约版正文' });
      const before = await readEditor('current');
      const target = await readEditor('target');
      const form = new FormData();
      for (const [name, value] of Object.entries({
        postId: 'current', title: '尚未保存的标题', date: '2032-04-01', category: '笔记',
        publishAt: '2032-04-02T00:02', body: '[[引用目标新标题]] [[引用目标旧标题]]',
      })) form.set(name, value);
      const url = new URL('/api/admin/publish-check/', origin);
      const request = new Request(url, { method: 'POST', body: form, headers: {
        cookie: SESSION_COOKIE + '=' + createSessionToken('fixture-author'),
        'sec-fetch-site': 'same-origin',
      } });
      const response = await POST({ request, url } as Parameters<typeof POST>[0]);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const result = await response.json();
      expect(result.issues).toMatchObject([
        { field: 'description' }, { field: 'body', reference: '引用目标旧标题', line: 1 }, { field: 'cover' },
      ]);
      expect(await readEditor('current')).toEqual(before);
      expect(await readEditor('target')).toEqual(target);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });
});
