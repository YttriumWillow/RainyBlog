import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { APIRoute } from 'astro';
import { resolveContentDir } from '../../lib/content/paths';
import { museumSource } from '../../lib/gallery';

// 使用外部内容目录时，随备份迁移的馆藏也沿用原来 /gallery/cma-*.jpg 的地址。
export const GET: APIRoute = async ({ params }) => {
  const file = params.art ?? '';
  const root = resolveContentDir();
  if (!root || !/^cma-\d+\.jpg$/.test(file) || !museumSource('/gallery/' + file)) {
    return new Response(null, { status: 404 });
  }
  try {
    const bytes = await readFile(path.join(root, 'artwork', file));
    return new Response(new Uint8Array(bytes), { headers: {
      'content-type': 'image/jpeg', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff',
    }});
  } catch { return new Response(null, { status: 404 }); }
};
