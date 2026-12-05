import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

// 用 || 而不是 ??：GitHub Actions 里没配 SITE_URL 变量时会传空字符串，
// ?? 不会回退，Astro 拿到空的 site 会在构建时报 "Invalid URL"
const site = process.env.SITE_URL || 'https://blog.example.com';

// 开发时让 /admin/ 也能直接打开写作后台：
// Astro 的 dev 服务器只按完整文件名提供 public/ 里的文件，
// 不会把 public/admin/index.html 当成目录首页（构建后的站点和 nginx 都会）。
const adminIndex = {
  name: 'admin-index',
  enforce: 'pre',
  configureServer(server) {
    // 直接 use（不 return 函数）才会排在 Vite 内部中间件之前
    server.middlewares.use((req, _res, next) => {
      const url = req.url ?? '';
      if (url === '/admin' || url === '/admin/' || url.startsWith('/admin/?')) {
        req.url = '/admin/index.html';
      }
      next();
    });
  },
};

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
  vite: {
    plugins: [adminIndex],
  },
});
