/**
 * 动态 sitemap：每次请求按当前文章生成。
 *
 * 以前是 @astrojs/sitemap 集成在构建时写的；按需渲染之后新文章不会触发构建，
 * 静态 sitemap 就永远停在构建那一刻，所以改成请求时生成。
 */
import type { APIRoute } from 'astro';
import { loadSiteConfig } from '../data/site';
import { lastChange } from '../lib/content/publication';
import {
  categoryUrl,
  getPublishedPosts,
  groupByCategory,
  postUrl,
} from '../lib/posts';

const escapeXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL('https://blog.example.com');
  const posts = await getPublishedPosts();
  const siteConfig = await loadSiteConfig();

  // 用 Map 而不是数组：固定页面和文章、分类可能指向同一个地址，去重后只留一条
  const entries = new Map<string, string>();
  const add = (path: string, lastmod?: string) => {
    if (!entries.has(path)) entries.set(path, lastmod ?? '');
  };

  add('/');
  add('/archive/');
  add('/gallery/');
  add('/categories/');
  add('/about/');
  for (const page of siteConfig.pages ?? []) {
    if (page.slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page.slug)) add('/p/' + page.slug + '/');
  }
  for (const post of posts) add(postUrl(post), new Date(lastChange(post.data)).toISOString());
  for (const category of groupByCategory(posts).keys()) add(categoryUrl(category));

  const body = [...entries]
    .map(([path, lastmod]) => {
      const loc = escapeXml(new URL(path, base).href);
      return `  <url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
    })
    .join('\n');

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        // no-cache：允许缓存，但每次都要向服务器确认有没有变（会发 If-None-Match 之类的条件请求）
        'cache-control': 'no-cache',
      },
    },
  );
};
