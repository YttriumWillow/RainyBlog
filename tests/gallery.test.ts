import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session';
import { galleryPath } from '../src/lib/content/paths';
import { featuredImages, museumSource, readGallery, uploadedImages, type GalleryItem } from '../src/lib/gallery';
import { galleryLayout } from '../src/lib/gallery-layout';
import { isImageSource, isUpload, previewSrc } from '../src/lib/images';
import { GET, POST } from '../src/pages/api/admin/gallery';
import { POST as upload } from '../src/pages/api/admin/upload';
import { GET as getFile } from '../src/pages/uploads/[file]';
import { loadShelfDisplayConfig, resetShelfDisplayCache, saveShelfDisplayConfig, shelfBookConfigSchema } from '../src/lib/archive-wall/config';
import { arrangeLibrary, makeScene } from '../src/lib/archive-wall/library';
import { loadLibrary } from '../src/lib/archive-wall/source';
import { getPublishedPosts } from '../src/lib/posts';

const host = 'localhost:4321';
const base = 'http://' + host;
let root: string;
let cookie: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gallery-'));
  vi.stubEnv('CONTENT_DIR', root);
  vi.stubEnv('BLOG_UPLOADS_DIR', '');
  vi.stubEnv('BLOG_POSTS_DIR', '');
  vi.stubEnv('BLOG_SHELF_DISPLAY', '');
  vi.stubEnv('SESSION_SECRET', 'g'.repeat(48));
  cookie = SESSION_COOKIE + '=' + createSessionToken('test');
});
afterEach(async () => {
  resetShelfDisplayCache();
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true });
});

function context(body?: FormData | object, auth = true, origin = base, route = 'gallery/') {
  const url = new URL('/api/admin/' + route, base);
  const request = new Request(url, {
    method: body ? 'POST' : 'GET', headers: { host, origin, cookie: auth ? cookie : '' },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  });
  return { request, url } as Parameters<typeof GET>[0];
}
function uploadFile(data: Uint8Array, name: string, auth = true) {
  const form = new FormData();
  form.set('file', new File([new Uint8Array(data)], name));
  return upload(context(form, auth, base, 'upload/'));
}
function getImage(src: string) {
  const url = new URL(src, base);
  return getFile({ ...context(), url, params: { file: url.pathname.split('/')[2] } });
}
const photo = (src: string, featured = true): GalleryItem => ({ src, featured, title: '远山', caption: '暮色与飞鸟。' });
const image = () => sharp({ create: { width: 1400, height: 800, channels: 3, background: '#aa6027' } });

describe('管理画廊及原图', () => {
  it('按首次出现排序分类，未归类的旧图和移出的馆藏不会被自动重置', async () => {
    const src = '/gallery/cma-103244.jpg';
    const items = [{ ...photo(src), category: ' 雨与山 ' }, photo('/gallery/cma-111654.jpg')];
    const add = await POST(context({ revision: (await readGallery()).revision, items }));
    expect(add.ok).toBe(true);
    const gallery = await featuredImages();
    const { counts, images } = galleryLayout(gallery, '雨与山');
    expect([...counts]).toEqual([['雨与山', 1], ['未分类', 1]]);
    expect(images.map(i => i.src)).toEqual([src]);
    expect(galleryLayout(gallery, '不存在').images).toEqual(gallery);
    expect(museumSource(src)).toBe('https://www.clevelandart.org/art/1921.318');
    expect((await POST(context({ revision: (await readGallery()).revision, items: [] }))).ok).toBe(true);
    expect(await featuredImages()).toEqual([]);
  });

  it('拼图数量变化时完整保留顺序，避免单幅拖尾', () => {
    for (let count = 0; count <= 31; count++) {
      const items = Array.from({ length: count }, (_, i) => photo('/uploads/' + i + '-abcdef.png'));
      const { groups } = galleryLayout(items, null);
      expect(groups.flatMap(g => g.group)).toEqual(items);
      expect(groups.every(g => g.group.length <= 5 && (count <= 1 || g.group.length > 1))).toBe(true);
    }
  });

  it('前三幅中的竖构图优先占用跨行位置', () => {
    for (const [portrait, expected] of ['lead-first', 'portrait-second', 'portrait-third'].entries()) {
      const items = Array.from({ length: 5 }, (_, i) => ({ ...photo(String(i)), ratio: i === portrait ? .72 : 1.4 }));
      expect(galleryLayout(items, null).groups[0].shape).toBe(expected);
    }
  });

  it('保护私有目录、写入和上传，忽略没有配置文件的空画廊', async () => {
    expect((await GET(context(undefined, false))).status).toBe(401);
    expect((await GET(context(undefined, false, base, 'gallery/?uploads=1'))).status).toBe(401);
    expect((await POST(context({}, false))).status).toBe(401);
    expect((await uploadFile(new Uint8Array(0), 'a.jpg', false)).status).toBe(401);
    expect((await POST(context({}, true, 'https://elsewhere.example'))).status).toBe(403);
    expect((await upload(context(new FormData(), true, 'https://elsewhere.example'))).status).toBe(403);
    expect(await featuredImages()).toEqual([]);
    expect(await uploadedImages()).toEqual([]);
    expect(galleryPath()).toBe(path.join(root, 'gallery.json'));
  });

  it.each(['png', 'jpg', 'webp', 'gif', 'avif'] as const)('验证 %s，保留原图，只将缩略图用于预览', async ext => {
    const data = await image().toFormat(ext === 'jpg' ? 'jpeg' : ext).toBuffer();
    const response = await uploadFile(data, '山水.' + ext);
    expect(response.status).toBe(200);
    const { url, width, height } = await response.json();
    expect(isUpload(url)).toBe(true);
    expect([width, height]).toEqual([1120, 640]);
    expect(await uploadedImages()).toEqual([url]);
    const original = await getImage(url);
    expect(Buffer.from(await original.arrayBuffer()).equals(data)).toBe(true);
    const preview = await getImage(previewSrc(url));
    expect(preview.headers.get('content-type')).toBe('image/webp');
    expect((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width).toBe(1120);
    expect(await featuredImages()).toEqual([]);
  });

  it('拒绝伪造后缀、非图片和超限文件', async () => {
    expect((await uploadFile(await image().png().toBuffer(), 'a.jpg')).status).toBe(415);
    expect((await uploadFile(Buffer.from('<svg/>'), 'a.png')).status).toBe(415);
    expect((await uploadFile(new Uint8Array(8 * 1024 * 1024 + 1), 'big.png')).status).toBe(413);
    expect(await uploadedImages()).toEqual([]);
  });

  it('精选顺序与封面彼此独立。并发保存时只接受仍匹配当前版本的修改', async () => {
    const { revision } = await readGallery();
    const data = await image().png().toBuffer();
    const a = (await (await uploadFile(data, 'a.png')).json()).url;
    const duplicate = await (await uploadFile(data, 'repeat.png')).json();
    expect(duplicate).toMatchObject({url:a,duplicate:true});
    const b = (await (await uploadFile(await image().resize(200).png().toBuffer(), 'b.png')).json()).url;
    const items = [photo(b, false), photo(a)];
    const saved = await Promise.all([POST(context({ items, revision })), POST(context({ items, revision }))]);
    expect(saved.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await featuredImages()).toEqual([photo(a)]);
    expect((await readGallery()).items).toEqual(items);
    const reversed = await POST(context({ revision: (await readGallery()).revision, items: [photo(b), photo(a)] }));
    expect(reversed.ok).toBe(true);
    expect(await featuredImages()).toEqual([photo(b), photo(a)]);
    await saveShelfDisplayConfig({ books: { book: { cover: { src: b, focus: 25 } } } });
    const removed = await POST(context({ revision: (await readGallery()).revision, items: [] }));
    expect(removed.ok).toBe(true);
    expect(await featuredImages()).toEqual([]);
    expect((await loadShelfDisplayConfig()).config.books.book.cover).toEqual({ src: b, focus: 25 });
    expect((await getImage(b)).ok).toBe(true);
  });

  it('保护损坏的画廊配置，不接收不存在、重复或来自外部的相片', async () => {
    const { revision } = await readGallery();
    const missing = photo('/uploads/123-abcdef.png');
    for (const items of [[missing], [missing, missing], [photo('https://example.com/p.jpg')], [photo('/uploads/../secret')],
      [photo('/gallery/cma-12345.jpg')], [{ ...photo('/gallery/cma-103244.jpg'), category: 'a'.repeat(31) }]]) {
      expect((await POST(context({ revision, items }))).status).toBe(400);
    }
    await writeFile(galleryPath(), 'incomplete');
    expect((await readGallery()).problem).toBeTruthy();
    expect((await POST(context({ revision, items: [] }))).status).toBe(409);
    expect(await readFile(galleryPath(), 'utf8')).toBe('incomplete');
  });
});

describe('书封', () => {
  it('手动指定、从文章读取、后台覆盖及重置都指向同一书目', async () => {
    await mkdir(path.join(root, 'posts'));
    await writeFile(path.join(root, 'posts/story.md'),
      '---\ntitle: 画\ncategory: 散文\ndate: 2026-12-01\ncover: /pictures/a.jpg\n---\n正文\n');
    const posts = await getPublishedPosts();
    const label = async () => {
      const { source, config } = await loadLibrary(posts);
      return makeScene(arrangeLibrary(source, config).bays).bays[0].labels[0];
    };
    expect((await label()).cover).toEqual({ src: '/pictures/a.jpg' });
    const src = 'https://images.example.org/a.png?size=2';
    await saveShelfDisplayConfig({ books: { story: { cover: src, tone: 'dai' } } });
    expect((await label()).cover).toEqual({ src });
    for (const style of ['wash', 'ink'] as const) {
      const cover = { src, fit: 'contain' as const, style };
      await saveShelfDisplayConfig({ books: { story: { cover } } });
      expect((await label()).cover).toEqual(cover);
    }
    expect(shelfBookConfigSchema.safeParse({ cover: { src, style: 'invalid' } }).success).toBe(false);
    await saveShelfDisplayConfig({ books: {} });
    expect((await label()).cover?.src).toBe('/pictures/a.jpg');
  });

  it('验证可加载的图源和取景范围', () => {
    for (const src of ['', 'javascript:alert(1)', '//external.example', 'data:text/html,x', 'file:///local',
      'https://me:secret@external.example', '/\\external.example', 'http://example.org/a.png', '/a\nb']) {
      expect(isImageSource(src)).toBe(false);
      expect(shelfBookConfigSchema.safeParse({ cover: { src } }).success).toBe(false);
    }
    for (const focus of [-1, 101, 25.2]) {
      expect(shelfBookConfigSchema.safeParse({ cover: { src: '/a.jpg', focus } }).success).toBe(false);
    }
  });
});
