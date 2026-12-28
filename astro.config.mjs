import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import { markdownProcessor, shikiConfig } from './src/lib/content/markdown.ts';

// 用 || 而不是 ??：GitHub Actions 里没配 SITE_URL 变量时会传空字符串，
// ?? 不会回退，Astro 拿到空的 site 会在构建时报 "Invalid URL"
const site = process.env.SITE_URL || 'https://blog.example.com';

export default defineConfig({
  site,
  trailingSlash: 'always',
  // 正文按需渲染，避免鼠标划过时同时预取整排文章和画廊原图。
  prefetch: false,

  // 按需渲染：页面在请求到来时才生成 HTML。
  // 好处是「发文章」不再需要构建，改内容立刻生效；代价是必须有一个常驻的 Node 进程。
  output: 'server',
  // standalone：构建产物自带一个入口文件（dist/server/entry.mjs），
  // 用 node 直接启动即可，不需要再套一层 @astrojs/node 之外的服务器。
  adapter: node({ mode: 'standalone' }),

  // 立体模式按需加载。单独缓存 Three.js 的核心和渲染器，调整书架时无需重新下载它们。
  vite: {
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'three-core', test: /\/three\/build\/three\.core\.js$/ },
              { name: 'three-webgl', test: /\/three\/build\/three\.module\.js$/ },
            ],
          },
        },
      },
    },
  },

  // 关掉 Astro 自带的 CSRF 检查（它拿请求 URL 的 origin 去比 Origin 头）。
  // 线上是 Caddy 终止 TLS 再反代到 127.0.0.1:4321，Node 进程看到的请求 URL 是
  // http://<域名>，而浏览器发来的 Origin 是 https://<域名>，自带的检查会把
  // 所有表单提交都判成跨站。真正的同源校验在 src/lib/auth/guard.ts 里，
  // 它比对的是环境变量 SITE_URL，不受反向代理影响。
  security: { checkOrigin: false },

  markdown: {
    // 处理器和代码高亮选项都来自 src/lib/content/markdown.ts，
    // 运行时渲染文章用的也是这一份，保证两边输出完全一致。
    processor: markdownProcessor,
    shikiConfig,
  },
});
