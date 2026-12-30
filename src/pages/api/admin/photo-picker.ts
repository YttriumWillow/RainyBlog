import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { searchPhotoPicker } from '../../../lib/photo-picker-server';

const query = z.object({
  source: z.enum(['gallery', 'uploads']),
  q: z.string().max(200).optional(),
  category: z.string().max(30).optional(),
  view: z.enum(['all', 'recent', 'favorites']).optional(),
  ids: z.array(z.string().max(2055).refine(id => /^[a-f0-9]{64}$/.test(id) || id.startsWith('memory:/'))).max(200).optional(),
  exclude: z.array(z.string().max(2048)).max(20000).optional(),
  offset: z.coerce.number().int().min(0).max(10000000).optional(),
  limit: z.coerce.number().int().min(1).max(48).optional(),
});
const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

async function respond(input: unknown) {
  const parsed = query.safeParse(input);
  if (!parsed.success) return fail('图片筛选参数无效。', 400);
  try { return Response.json(await searchPhotoPicker(parsed.data), { headers }); }
  catch { return fail('无法读取图片列表，请稍后重试。', 500); }
}
export const GET: APIRoute = async ({ request, url }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  // 收藏和排除列表通过 POST 发送，避免在 URL 中暴露和超出长度限制。
  return respond({
    source: url.searchParams.get('source'),
    q: url.searchParams.get('q') ?? undefined,
    category: url.searchParams.get('category') ?? undefined,
    offset: url.searchParams.get('offset') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
  });
};
export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  const reader = request.body?.getReader();
  if (!reader) return fail('请求内容为空。', 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); return fail('筛选内容过大。', 413); }
      chunks.push(part.value);
    }
    const body = Buffer.concat(chunks).toString('utf8');
    return respond(JSON.parse(body));
  } catch { return fail('请求内容无效。', 400); }
};
