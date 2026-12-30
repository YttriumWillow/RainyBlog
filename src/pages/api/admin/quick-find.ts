import type { APIRoute } from 'astro';
import { requireAdminApi } from '../../../lib/auth/guard';
import { quickPosts } from '../../../lib/admin/quick-find';
import { scanPosts } from '../../../lib/content/posts';
import { workingStates } from '../../../lib/content/working';

export const GET: APIRoute = async ({ request, url }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 160);
  if (!query) return Response.json({ items: [], total: 0 });
  const [{ posts }, working] = await Promise.all([scanPosts(), workingStates()]);
  return Response.json(quickPosts(posts, working, query));
};
