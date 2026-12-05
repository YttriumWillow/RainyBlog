import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

const site = process.env.SITE_URL ?? 'https://blog.example.com';

export default defineConfig({
  site,
  trailingSlash: 'always',
  markdown: {
    // Astro 7 默认用 Sätteri 处理器，它不跑 remark/rehype 插件。
    // 公式和原始 HTML 都需要插件，所以显式切回 unified 处理器。
    // unified 默认已带 remark-gfm 与 rehype-raw，这里只补数学公式。
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [rehypeKatex],
    }),
    // 代码高亮：浅色 / 深色两套主题，颜色走 CSS 变量。
    // 注意 shikiConfig 要放在 markdown 顶层，unified() 不接收这个选项。
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
      wrap: false,
    },
  },
  integrations: [sitemap()],
});
