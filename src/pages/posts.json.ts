/**
 * 文章清单：列表页在浏览器里筛选时要用的全量数据。
 *
 * 服务端先把当前条件的结果渲染出来（不加载 JS 也能看），
 * 用户第一次点筛选条件时才来取这份清单，之后的筛选全在浏览器里做。
 */
import { createHash } from 'node:crypto';
import type { APIRoute } from 'astro';
import { toEntries } from '../lib/content/entries';
import { getPublishedPosts } from '../lib/posts';

export const GET: APIRoute = async ({ request }) => {
  const posts = await getPublishedPosts();

  // ETag 使用可见文章的 ID 和内容摘要，恢复同名同尺寸的文件也会刷新。
  // 任何一篇文章变了，ETag 就变；没变就回 304，浏览器直接用上次那份。
  const fingerprint = posts.map((post) => post.id + ':' + post.sourceHash).join('|');
  const etag = '"' + createHash('sha1').update(fingerprint).digest('hex') + '"';

  const headers = {
    etag,
    // no-cache：可以缓存，但每次用之前都要问一句服务器"还是这一份吗"
    'cache-control': 'no-cache',
  };
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(JSON.stringify({ posts: toEntries(posts) }), {
    headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
  });
};
