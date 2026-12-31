/**
 * 每个请求都会先经过这里（页面和接口都是）。
 *
 * 做的事情：
 *   1. /uploads/<文件名> 补结尾斜杠以匹配 trailingSlash: 'always'；
 *   2. ADMIN_ENABLED=0 时对后台页面和接口统一返回 404；
 *   3. 后台页面 / 后台接口：没登录就不让进；
 *   4. 后台相关的响应加上"别缓存、别被嵌进 iframe、别带 Referer"这几个头。
 */
import { recordFailure } from './lib/admin/runtime';
import { publicHtml } from './lib/public-html';
import { defineMiddleware } from 'astro:middleware';
import { adminEnabled, requireApi, requirePage } from './lib/auth/guard';
import { warmupRenderer } from './lib/content/render';
import { contentRoot } from './lib/content/paths';
import { withContentLock } from '../scripts/content-lock.mjs';

// 开发时 Astro 会把 .env 读进 import.meta.env，但不会写进 process.env；
// 我们的代码统一读 process.env（线上由 systemd 注入），所以在这里补一次。
// 只补"还没有"的键：真实的环境变量优先。
for (const [key, value] of Object.entries(import.meta.env)) {
  if (typeof value === 'string' && process.env[key] === undefined) process.env[key] = value;
}

// 进程启动时做一次预热：Markdown 渲染器第一次渲染要加载 Shiki，比较慢。
const boot = globalThis as typeof globalThis & { __blogBooted?: boolean };
if (import.meta.env.PROD && !boot.__blogBooted) {
  boot.__blogBooted = true;
  void warmupRenderer().catch((error) => console.error('[boot] 渲染器预热失败：', error));
}

/** 登录页本身当然不用登录才能看 */
const isPublicAdminPage = (path: string) => path === '/admin/login/';

export const onRequest = defineMiddleware(async (context, next) => {
  const { url, request } = context;
  const path = url.pathname;

  // 上传的图片地址是 /uploads/<文件名>（没有结尾斜杠），而站点配置了 trailingSlash: 'always'。
  if (['GET', 'HEAD'].includes(request.method) && (/^\/uploads\/[^/]+$/.test(path) || /^\/gallery\/cma-\d+\.jpg$/.test(path))) {
    return context.rewrite(path + '/');
  }

  const isApi = path === '/api/admin' || path.startsWith('/api/admin/');
  const isShelfAdmin = path === '/shelf-admin' || path === '/shelf-admin/';
  const isAdminPath = path === '/admin' || path.startsWith('/admin/');

  if ((isApi || isShelfAdmin || isAdminPath) && !adminEnabled()) {
    const headers = { 'cache-control': 'no-store' };
    return isApi
      ? Response.json({ error: 'Not Found' }, { status: 404, headers })
      : new Response('Not Found', { status: 404, headers });
  }

  const isPage = isShelfAdmin || (isAdminPath && !isPublicAdminPage(path));

  if (isApi || isPage) {
    const denied = isApi ? requireApi(request) : requirePage(request, url);
    if (denied) return denied;
  }

  const mutation = !['GET','HEAD','OPTIONS'].includes(request.method) && (isApi || isPage)
    && !['/api/admin/logout/', '/api/admin/preview/', '/api/admin/publish-check/', '/api/admin/photo-picker/'].includes(path);
  let response: Response;
  try {
    response = mutation ? await withContentLock(contentRoot(), () => next()) : await next();
    recordFailure(path, response.status);
  } catch (error) {
    recordFailure(path, 500);
    throw error;
  }

  if (isApi || isPage || isPublicAdminPage(path)) {
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('Referrer-Policy', 'no-referrer');
  }
  return import.meta.env.PROD ? publicHtml(path, request, response) : response;
});
