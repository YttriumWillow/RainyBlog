import type { APIRoute } from 'astro';
import { requireAdminApi } from '../../../lib/auth/guard';
import { loadLibrary } from '../../../lib/archive-wall/source';
import { loadPosts } from '../../../lib/content/posts';

// 只在打开样张时读取公开书目，未发布的内容由编辑器在本地填入。
export const GET: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  const { source, config } = await loadLibrary(await loadPosts());
  return Response.json({ source, config }, { headers: { 'Cache-Control': 'private, no-store' } });
};
