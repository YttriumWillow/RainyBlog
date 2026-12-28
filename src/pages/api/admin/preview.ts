/**
 * 预览：把 Markdown 渲染成 HTML（和文章页用的是同一个渲染器）。
 * 只在已登录 + 同源时才响应（中间件管登录，这里管同源）。
 */
import type { APIRoute } from 'astro';
import { assertSameOrigin } from '../../../lib/auth/guard';
import { renderMarkdown } from '../../../lib/content/render';

/** 正文最长 2 MB（普通文章远小于这个数；主要是防止有人拿它当算力接口用） */
const MAX_CHARS = 2_000_000;

export const POST: APIRoute = async ({ request }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  let markdown: string;
  try {
    const body = (await request.json()) as { markdown?: unknown };
    markdown = typeof body.markdown === 'string' ? body.markdown : '';
  } catch {
    return Response.json({ error: '请求体不是 JSON' }, { status: 400 });
  }
  if (markdown.length > MAX_CHARS) {
    return Response.json({ error: '正文太长了' }, { status: 413 });
  }

  try {
    const { html } = await renderMarkdown(markdown);
    return Response.json({ html });
  } catch (error) {
    return Response.json({ error: '渲染失败：' + (error as Error).message }, { status: 500 });
  }
};
