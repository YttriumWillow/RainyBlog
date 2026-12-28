/**
 * 搜索接口：/api/search/?q=关键词
 * 搜索页在用户输入时调它刷新结果；直接打开这个地址也能拿到 JSON。
 */
import type { APIRoute } from 'astro';
import { searchPage, parseSearchPage } from '../../lib/content/search';
import { getPublishedPosts } from '../../lib/posts';

export const GET: APIRoute = async ({ url }) => {
  const query = (url.searchParams.get('q') ?? '').trim();
  const page = parseSearchPage(url.searchParams.get('page'));
  const body = searchPage(query ? await getPublishedPosts() : [], query, page);
  return Response.json(body, { headers: { 'cache-control': 'no-cache' } });
};
