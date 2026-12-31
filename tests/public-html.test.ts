import { describe, expect, it } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { publicHtml } from '../src/lib/public-html';

const html = '<!doctype html><title>雨季</title><p>春水初生。</p>'.repeat(200);
const url = 'https://example.com/';
const sample = (encoding: string, extra: Record<string, string> = {}) =>
  new Request(url, { headers: { 'accept-encoding': encoding, ...extra } });
const page = (extra: Record<string, string> = {}) => new Response(html, {
  headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(html)), ...extra },
});

describe('公开目录的传输压缩', () => {
  it.each(['/', '/archive/', '/gallery/'])('只为明确支持 gzip 的读者压缩 %s，保留字节和原有缓存维度', async path => {
    const res = publicHtml(path, sample('br, GZip; q=0.9, deflate'), page({ vary: 'Cookie, Accept-Language' }));
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('vary')).toBe('Cookie, Accept-Language, Accept-Encoding');
    const compressed = Buffer.from(await res.arrayBuffer());
    expect(compressed.length).toBeLessThan(Buffer.byteLength(html));
    expect(gunzipSync(compressed).toString()).toBe(html);
  });

  it.each(['', 'br', 'identity', 'gzip;q=0, *;q=1', 'gzip;q=bogus', 'gzip;q=0.1, identity;q=0.9'])(
    '未接受或不优先选择 gzip 时保留原文和协商标记 %s', async value => {
      const r = publicHtml('/', sample(value), page({ vary: 'Accept-Encoding' }));
      expect(r.headers.get('content-encoding')).toBeNull();
      expect(r.headers.get('vary')).toBe('Accept-Encoding, Cookie');
      expect(r.headers.get('content-length')).toBe(String(Buffer.byteLength(html)));
      expect(await r.text()).toBe(html);
    });

  it('HEAD 与 GET 返回相同的编码信息，空响应不写正文', () => {
    const request = new Request(url, { method: 'HEAD', headers: { 'accept-encoding': '*;q=1' } });
    const res = publicHtml('/', request, new Response(null, { headers: { 'content-type': 'text/html' } }));
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(res.body).toBeNull();
  });

  it('登录态、带凭证、范围请求、禁止转换时均保留原文', async () => {
    for (const [key, value] of [['cookie', 'session=test'], ['authorization', 'example'], ['range', 'bytes=0-99'], ['cache-control', 'no-transform']]) {
      const res = publicHtml('/', sample('gzip', { [key]: value }), page());
      expect(res.headers.get('content-encoding')).toBeNull();
      expect(await res.text()).toBe(html);
    }
  });
  it('保留已有编码、校验标记、私人响应、部分内容、非页面响应及错误页', () => {
    for (const [key, value] of [['set-cookie','example=x'],['cache-control','private, no-store'],['cache-control','public, no-transform'],
      ['content-encoding','br'],['content-range','bytes 0-9/20'],['etag','"page"'],['content-type','application/json']]) {
      const r = page({ [key]: value });
      expect(publicHtml('/', sample('gzip'), r)).toBe(r);
    }
    const error = new Response('error', { status: 500, headers: { 'content-type': 'text/html' } });
    expect(publicHtml('/', sample('gzip'), error)).toBe(error);
  });
  it('跳过其余路由和表单提交', () => {
    const r = page();
    for (const path of ['/admin/', '/admin/login/', '/shelf-admin/', '/posts/notes/', '/api/admin/media/', '/gallery/demo.jpg'])
      expect(publicHtml(path, sample('gzip'), r)).toBe(r);
    expect(publicHtml('/', new Request(url, { method: 'POST' }), r)).toBe(r);
  });
});
