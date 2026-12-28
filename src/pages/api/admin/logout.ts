/**
 * 退出登录：清掉会话 Cookie。
 * 只接受 POST —— 用 GET 的话，别人放一个 <img src="/api/admin/logout"> 就能把你踢下线。
 */
import type { APIRoute } from 'astro';
import { assertSameOrigin } from '../../../lib/auth/guard';
import { clearSessionCookieHeader } from '../../../lib/auth/session';

export const POST: APIRoute = async ({ request }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  const cookie = clearSessionCookieHeader();
  // 表单提交（没有 JS）：跳回登录页；fetch：返回 JSON
  if ((request.headers.get('content-type') ?? '').includes('form')) {
    return new Response(null, { status: 303, headers: { location: '/admin/login/', 'set-cookie': cookie } });
  }
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie } });
};
