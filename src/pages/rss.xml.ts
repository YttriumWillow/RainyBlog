import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadSiteConfig } from '../data/site';
import { getPublishedPosts, postUrl } from '../lib/posts';

export async function GET(context: APIContext) {
  const [site, posts] = await Promise.all([loadSiteConfig(), getPublishedPosts()]);
  return rss({
    title: site.title,
    description: site.description,
    site: context.site ?? 'https://blog.example.com',
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.publishedAt ?? post.data.date,
      description: post.data.description,
      link: postUrl(post),
      categories: [post.data.category, ...post.data.tags],
    })),
    customData: '<language>zh-CN</language>',
  });
}
