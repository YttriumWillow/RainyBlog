/**
 * 写作后台的 OAuth 中转服务（零依赖，只用 Node 内置模块）。
 *
 * Sveltia CMS 的 GitHub 登录走"授权码"流程：浏览器不能持有 client_secret，
 * 所以由这个服务在服务端完成 code → token 的交换，再把 token 用 postMessage
 * 传回后台弹窗。整个流程只有两个地址：
 *
 *   GET /auth      跳转到 GitHub 授权页
 *   GET /callback  GitHub 授权后跳回这里，换取 token 并传回后台
 *
 * 环境变量：
 *   GITHUB_CLIENT_ID      GitHub OAuth App 的 Client ID
 *   GITHUB_CLIENT_SECRET  GitHub OAuth App 的 Client secret
 *   SITE_ORIGIN           博客地址，例如 https://blog.example.com
 *   PORT / HOST           监听地址，默认 127.0.0.1:3001
 *   INSECURE_COOKIES=1    仅用于本地测试：允许 http:// 并去掉 Cookie 的 Secure 标记
 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const CLIENT_ID = process.env.GITHUB_CLIENT_ID ?? '';
const CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET ?? '';
const SITE_ORIGIN = (process.env.SITE_ORIGIN ?? '').replace(/\/+$/, '');
const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';
const INSECURE = process.env.INSECURE_COOKIES === '1';
const AUTHORIZE_URL =
  process.env.GITHUB_AUTHORIZE_URL ?? 'https://github.com/login/oauth/authorize';
const TOKEN_URL = process.env.GITHUB_TOKEN_URL ?? 'https://github.com/login/oauth/access_token';

if (!CLIENT_ID || !CLIENT_SECRET || !SITE_ORIGIN) {
  console.error('缺少环境变量：GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET、SITE_ORIGIN');
  process.exit(1);
}

let siteUrl;
try {
  siteUrl = new URL(SITE_ORIGIN);
} catch {
  console.error(`SITE_ORIGIN 不是合法的地址：${SITE_ORIGIN}`);
  process.exit(1);
}
const siteOrigin = siteUrl.origin;
if (siteUrl.protocol !== 'https:' && !INSECURE) {
  console.error('SITE_ORIGIN 必须是 https://（本地测试可设置 INSECURE_COOKIES=1）');
  process.exit(1);
}

const STATE_COOKIE = 'cms_oauth_state';
const ALLOWED_SCOPES = new Set(['repo', 'public_repo', 'user', 'read:user']);

const clearCookie = `${STATE_COOKIE}=; Path=/callback; Max-Age=0; HttpOnly; SameSite=Lax${
  INSECURE ? '' : '; Secure'
}`;

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

/** 放进 <script> 里的 JSON：转义掉可能提前结束脚本的字符 */
const safeJson = (value) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/**
 * 授权结束后返回给弹窗的页面。
 * 握手顺序：先向后台发 authorizing:github，后台回一条同样的消息，
 * 收到后把结果发给后台（目标地址用后台的实际来源，避免把 token 泄露给别的窗口）。
 */
function resultPage(payload) {
  const nonce = randomBytes(16).toString('base64');
  const body = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>登录中</title>
<p>正在返回写作后台…</p>
<script nonce="${nonce}">
(function () {
  var provider = 'github';
  var result = ${safeJson(payload)};
  var authorizing = 'authorizing:' + provider;
  var message =
    'authorization:' + provider + (result.error ? ':error:' : ':success:') + JSON.stringify(result);
  var opener = window.opener;
  if (!opener) {
    document.querySelector('p').textContent = '登录已完成，请回到后台页面。';
    return;
  }
  window.addEventListener('message', function (event) {
    if (event.source === opener && event.data === authorizing) {
      opener.postMessage(message, event.origin);
      window.close();
    }
  });
  opener.postMessage(authorizing, ${safeJson(siteOrigin)});
})();
</script>
</html>
`;
  return {
    body,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`,
    },
  };
}

function startAuth(url, res) {
  if (url.searchParams.get('provider') !== 'github') return send(res, 400, 'unsupported provider');

  // 只为本站的后台服务
  const siteId = url.searchParams.get('site_id') ?? '';
  let origin = '';
  try {
    origin = new URL(`${siteUrl.protocol}//${siteId}`).origin;
  } catch {
    return send(res, 400, 'bad site_id');
  }
  if (origin !== siteOrigin) return send(res, 403, 'site not allowed');

  const scope = (url.searchParams.get('scope') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => ALLOWED_SCOPES.has(s));
  if (scope.length === 0) scope.push('repo');

  const state = randomBytes(24).toString('hex');
  const authorize = new URL(AUTHORIZE_URL);
  authorize.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: `${siteOrigin}/callback`,
    scope: scope.join(','),
    state,
    allow_signup: 'false',
  }).toString();

  send(res, 302, '', {
    location: authorize.toString(),
    'set-cookie': `${STATE_COOKIE}=${state}; Path=/callback; Max-Age=300; HttpOnly; SameSite=Lax${
      INSECURE ? '' : '; Secure'
    }`,
  });
}

async function finishAuth(url, req, res) {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? '';
  const cookie =
    (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${STATE_COOKIE}=`))
      ?.slice(STATE_COOKIE.length + 1) ?? '';

  const stateOk =
    !!code &&
    state.length > 0 &&
    state.length === cookie.length &&
    timingSafeEqual(Buffer.from(state), Buffer.from(cookie));
  if (!stateOk) {
    const page = resultPage({ provider: 'github', error: 'state_mismatch', errorCode: 'CSRF_DETECTED' });
    return send(res, 400, page.body, { ...page.headers, 'set-cookie': clearCookie });
  }

  let token = '';
  try {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'blog-cms-auth',
      },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code,
        redirect_uri: `${siteOrigin}/callback`,
      }),
    });
    const data = await response.json();
    if (!response.ok || data.error || !data.access_token) {
      throw new Error(data.error_description || data.error || `HTTP ${response.status}`);
    }
    token = data.access_token;
  } catch (error) {
    console.error('[auth] 换取 token 失败：', error.message);
    const page = resultPage({ provider: 'github', error: 'token_exchange_failed' });
    return send(res, 502, page.body, { ...page.headers, 'set-cookie': clearCookie });
  }

  const page = resultPage({ provider: 'github', token });
  return send(res, 200, page.body, { ...page.headers, 'set-cookie': clearCookie });
}

const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname === '/auth') return startAuth(url, res);
    if (url.pathname === '/callback') return await finishAuth(url, req, res);
    if (url.pathname === '/healthz') return send(res, 200, 'ok');
    return send(res, 404, 'not found');
  } catch (error) {
    console.error('[auth] 未预期的错误：', error);
    if (!res.headersSent) send(res, 500, 'internal error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[auth] 监听 ${HOST}:${PORT}，站点 ${siteOrigin}`);
});
