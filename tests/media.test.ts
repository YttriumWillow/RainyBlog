import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { mediaItems, mediaReferences, originalName, processImage, thumbnailImage, transformMedia, trashPrefix } from '../src/lib/admin/media';

const isolated = vi.hoisted(() => ({ root: '' }));
vi.mock('../src/lib/content/paths', () => ({
  contentRoot: () => isolated.root,
  siteConfigPath: () => isolated.root + '/site.json',
  uploadsDir: () => isolated.root + '/uploads'
}));
vi.mock('../src/lib/auth/guard', () => ({
  assertSameOrigin: () => undefined, requireAdminApi: () => undefined
}));
vi.mock('../scripts/content-lock.mjs', () => ({
  withContentLock: async (_root: string, fn: () => Promise<unknown>) => fn()
}));
import { POST } from '../src/pages/api/admin/upload';

const hash = (s: Buffer) => createHash('sha256').update(s).digest('hex');
const src = '/uploads/123456789-abcdef.png';
const other = '/uploads/123456790-fedcba.png';
const buf = (s: string) => Buffer.from(s);
const json = (v: unknown) => buf(JSON.stringify(v));
let png: Buffer, second: Buffer;
beforeAll(async () => {
  isolated.root = await mkdtemp(path.join(os.tmpdir(), 'rainy-media-test-'));
  await mkdir(path.join(isolated.root, 'uploads'));
  png = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#cc4422' } }).png().toBuffer();
  second = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#2255cc' } }).png().toBuffer();
});
afterAll(async () => { if (isolated.root) await rm(isolated.root, { recursive: true, force: true }); });

describe('media library', () => {
  it('uploads original names and deduplicates actual image bytes in an isolated directory', async () => {
    async function upload(name: string) {
      const form = new FormData();
      form.append('file', new File([new Uint8Array(png)], name, { type: 'image/png' }));
      return POST({ request: new Request('http://localhost/api/admin/upload/', { method: 'POST', body: form }) } as Parameters<typeof POST>[0]);
    }
    const first = await upload('原图.png');
    expect(first.status).toBe(200);
    const a = await first.json() as { url: string; duplicate: boolean };
    const b = await (await upload('另一张.png')).json() as typeof a;
    expect(a.duplicate).toBe(false);
    expect(b).toMatchObject({ url: a.url, duplicate: true });
    const names = JSON.parse(await readFile(path.join(isolated.root, 'media.json'), 'utf8'));
    expect(names[path.basename(a.url)]).toBe('原图.png');
    expect((await readdir(path.join(isolated.root, 'uploads'))).filter(n => n.endsWith('.png'))).toHaveLength(1);
    expect(originalName('C:\\folder\\图.png')).toBe('图.png');
  });

  function fixture() {
    const post = buf('---\ntitle: 雨天\nhero: ' + src + '\ncover: ' + src + '\n---\n![图](' + src + ')\n');
    return new Map<string, Buffer>([
      [src.slice(1), png], [other.slice(1), second], ['posts/rain.md', post],
      ['working/rain.json', json({ base: hash(post), text: post.toString() })],
      ['gallery.json', json({ items: [{ src, featured: true, category: '雨' }] })],
      ['shelf-display.json', json({ books: { rain: { cover: src } } })],
      ['shelf-layout.json', json({ books: { rain: { cover: src } } })],
      ['site.json', json({ avatar: src, logo: src, pages: [{ title: '关于', slug: 'about', body: src }] })],
      ['featured.json', json({ image: src })],
      ['media.json', json({ '123456789-abcdef.png': '雨.png' })]
    ]);
  }
  it('indexes body, hero, cover, site, shelf, gallery and working references', async () => {
    const files = fixture();
    const refs = mediaReferences(files).get(src)!.map(r => r.label).join('\n');
    for (const label of ['正文', '头图', '封面', '改稿', '精选画廊', '作者头像', '站点标志', '页面', 'featured.json']) expect(refs).toContain(label);
    const item = (await mediaItems(files)).find(i => i.src === src)!;
    expect(item).toMatchObject({ name: '雨.png', width: 12, height: 8, animated: false });
    expect(item.refs.length).toBeGreaterThanOrEqual(9);
  });
  it('reuses unchanged image facts and rereads only changed files', async () => {
    const files=fixture();
    const stamps=new Map([[src.slice(1),{size:png.length,mtimeMs:1}],[other.slice(1),{size:second.length,mtimeMs:1}]]);
    const read=vi.fn(async (key:string)=>files.get(key)!);
    const first=await mediaItems(files,stamps.keys(),read,stamps,'isolated-cache-test');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockClear();
    expect(await mediaItems(files,stamps.keys(),read,stamps,'isolated-cache-test')).toEqual(first);
    expect(read).not.toHaveBeenCalled();
    stamps.set(src.slice(1),{size:second.length,mtimeMs:2});
    files.set(src.slice(1),second);
    const updated=await mediaItems(files,stamps.keys(),read,stamps,'isolated-cache-test');
    expect(read).toHaveBeenCalledTimes(1);
    expect(updated.find(i=>i.src===src)).toMatchObject({width:8,height:12,bytes:second.length});
    expect(updated.some(i=>i.duplicateOf)).toBe(true);
  });
  it('makes compact first-frame thumbnails without enlarging originals', async () => {
    const large=await sharp({create:{width:1200,height:600,channels:3,background:'#2255cc'}}).png().toBuffer();
    const thumb=await thumbnailImage(large);
    expect(await sharp(thumb).metadata()).toMatchObject({width:240,height:120,format:'webp'});
    expect(await sharp(await thumbnailImage(png)).metadata()).toMatchObject({width:12,height:8});
  });
  it('converts deterministically and updates files, references and working bases', async () => {
    const files = fixture(), input = { kind: 'convert', sources: [src, other], format: 'webp', quality: 80, strip: true };
    const a = await transformMedia(files, input), b = await transformMedia(files, input);
    expect([...a].map(([k,v]) => [k,hash(v)])).toEqual([...b].map(([k,v]) => [k,hash(v)]));
    const converted = [...a.keys()].find(k => /^uploads\/123456789-.*\.webp$/.test(k))!;
    expect(converted).toBeTruthy();
    expect(a.has(src.slice(1))).toBe(false);
    expect(a.get(trashPrefix + path.basename(src))).toEqual(png);
    expect(a.get(trashPrefix + path.basename(other))).toEqual(second);
    expect([...a.keys()].filter(k => /^uploads\/\d+-[a-f0-9]{6}\.webp$/.test(k))).toHaveLength(2);
    expect(a.get('posts/rain.md')!.toString()).toContain('/' + converted);
    expect(a.get('site.json')!.toString()).toContain('/' + converted);
    expect(JSON.parse(a.get('working/rain.json')!.toString()).base).toBe(hash(a.get('posts/rain.md')!));
    expect(files.get('posts/rain.md')!.toString()).toContain(src);
  });
  it('protects references and rejects conflicting working copies', async () => {
    const files = fixture();
    await expect(transformMedia(files, { kind: 'trash', sources: [src] })).rejects.toThrow();
    files.set('working/rain.json', json({ base: '0'.repeat(64), text: files.get('posts/rain.md')!.toString() }));
    await expect(transformMedia(files, { kind: 'replace', sources: [src], replacement: other })).rejects.toThrow(/冲突/);
  });
  it('moves unused images to trash, restores them and permits purge', async () => {
    const files = new Map([[src.slice(1), png], [other.slice(1), second]]);
    const trashed = await transformMedia(files, { kind: 'trash', sources: [src] });
    expect(trashed.has(src.slice(1))).toBe(false);
    const restored = await transformMedia(trashed, { kind: 'restore', sources: [src] });
    expect(restored.get(src.slice(1))).toEqual(png);
    expect(restored.has('uploads/previews/' + path.basename(src) + '.webp')).toBe(true);
    const purged = await transformMedia(trashed, { kind: 'purge', sources: [src] });
    expect(purged.has(trashPrefix + path.basename(src))).toBe(false);
  });
  it('strips EXIF when requested', async () => {
    const jpeg = await sharp(png).withMetadata({ exif: { IFD0: { Artist: 'Rainy' } } }).jpeg().toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeTruthy();
    const stripped = await processImage(jpeg, 'jpeg', 90, true);
    const retained = await processImage(jpeg, 'jpeg', 90, false);
    expect((await sharp(stripped).metadata()).exif).toBeUndefined();
    expect((await sharp(retained).metadata()).exif).toBeTruthy();
  });
  it('rejects flattening animated images and preserves frames in WebP', async () => {
    const gif = Buffer.from('47494638396101000100800000000000ffffff21f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b', 'hex');
    expect((await sharp(gif).metadata()).pages).toBe(2);
    await expect(processImage(gif, 'jpeg', 80, true)).rejects.toThrow(/动图/);
    const webp = await processImage(gif, 'webp', 80, true);
    expect((await sharp(webp).metadata()).pages).toBe(2);
  });
});
