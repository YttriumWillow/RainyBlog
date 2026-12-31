/** 仅协商公开的书架、归档和画廊页面。文章、后台和接口保留原响应。 */
const publicPages = new Set(['/', '/archive/', '/gallery/']);

function wantsGzip(value: string | null) {
  if (!value) return false;
  let gzip: number | undefined, wildcard = 0, identity = 0;
  for (const part of value.toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(/\s*;\s*/);
    if (!['gzip', '*', 'identity'].includes(name)) continue;
    const q = params.find(p => /^q\s*=/.test(p))?.split('=')[1]?.trim();
    const weight = q === undefined ? 1 : /^(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(q) ? Number(q) : 0;
    if (name === 'gzip') gzip = weight;
    else if (name === '*') wildcard = weight;
    else identity = weight;
  }
  const quality = gzip ?? wildcard;
  return quality > 0 && quality >= identity;
}

export function publicHtml(path: string, request: Request, response: Response): Response {
  if (!publicPages.has(path) || !['GET', 'HEAD'].includes(request.method) || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  if (!/^text\/html\b/i.test(headers.get('content-type') ?? '') ||
      ['content-encoding', 'content-range', 'set-cookie', 'etag'].some(name => headers.has(name)) ||
      /\b(private|no-store|no-transform)\b/i.test(headers.get('cache-control') ?? '')) return response;

  // 即使本次不压缩，缓存也需要区分接受的编码和有无登录信息。
  const vary = (headers.get('vary') || '').toLowerCase().split(',').map(key => key.trim());
  if (!vary.includes('*')) {
    for (const key of ['Accept-Encoding', 'Cookie']) if (!vary.includes(key.toLowerCase())) headers.append('Vary', key);
  }
  const encode = !request.headers.has('cookie') && !request.headers.has('authorization') &&
    !request.headers.has('range') && !/\bno-transform\b/i.test(request.headers.get('cache-control') ?? '') &&
    wantsGzip(request.headers.get('accept-encoding'));
  let body = response.body;
  if (encode && (body || request.method === 'HEAD')) {
    headers.delete('content-length');
    headers.set('content-encoding', 'gzip');
    if (body) body = body.pipeThrough(new CompressionStream('gzip'));
  }
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
