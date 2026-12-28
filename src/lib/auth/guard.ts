/**
 * 门禁：页面和接口的登录校验、同源校验、登录限流。
 *
 * 都在 middleware.ts 里被调用；页面和接口自己不需要重复检查。
 */
import { readCookie, SESSION_COOKIE, verifySessionToken, type SessionPayload } from './session';

/** 是否启用后台（设 ADMIN_ENABLED=0 可在线上彻底关闭 /admin/ 与 /api/admin/*） */
export function adminEnabled(): boolean {
  return process.env.ADMIN_ENABLED !== '0';
}

/** 这个请求带没带有效的会话 */
export function readSession(request: Request): SessionPayload | null {
  return verifySessionToken(readCookie(request.headers.get('cookie'), SESSION_COOKIE));
}

const noStore = { 'cache-control': 'no-store' };

/** 后台页面：没登录就 302 到登录页，并把原来想去的地址记在 next 里 */
export function requirePage(request: Request, url: URL): Response | null {
  if (readSession(request)) return null;
  const next = encodeURIComponent(url.pathname + url.search);
  return new Response(null, {
    status: 302,
    headers: { location: `/admin/login/?next=${next}`, ...noStore },
  });
}

/** 后台接口：没登录就 401（接口不做跳转，前端 fetch 才能拿到结构化的错误） */
export function requireApi(request: Request): Response | null {
  if (readSession(request)) return null;
  return Response.json({ error: '未登录' }, { status: 401, headers: noStore });
}

export const requireAdminApi = requireApi;

// ---------- 同源校验（CSRF 防护） ----------

/**
 * 环境变量 SITE_URL 里写明的来源。
 * 线上由它说了算：不管中间过了几层代理，浏览器发来的 Origin 都应该等于它。
 */
function configuredOrigins(): Set<string> {
  const allowed = new Set<string>();
  for (const raw of (process.env.SITE_URL ?? '').split(',')) {
    const value = raw.trim();
    if (!value) continue;
    try {
      allowed.add(new URL(value).origin);
    } catch {
      // 写错了的环境变量：忽略这一条（总比把整个后台锁死好）
    }
  }
  return allowed;
}

/**
 * Origin 的主机名和请求自己的 Host 头一致 —— 也就是"同一个主机上的页面发来的请求"。
 *
 * 这条覆盖了没配 SITE_URL、或者用别的地址访问（比如内网 IP、端口转发、隧道）的情况。
 * 浏览器不会让网页脚本伪造 Host 头（它由目标地址决定），所以这是安全的同源判断。
 *
 * 顺带看 X-Forwarded-Host / X-Forwarded-Proto：反代把 Host 改成了后端地址时，用它们还原真实的主机和协议。
 */
function sameHost(request: Request, origin: string): boolean {
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  // X-Forwarded-Host 可能是逗号分隔的一串（每经过一层代理加一个），每一层都要比
  const hosts = [request.headers.get('host'), request.headers.get('x-forwarded-host')]
    .filter((value): value is string => !!value)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (!hosts.includes(originUrl.host.toLowerCase())) return false;

  // 反代告诉了我们真实协议时，协议也要一致：不让 http 的同主机页面往 https 的后台写
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto && originUrl.protocol !== proto + ':') return false;

  return true;
}

/**
 * 写请求的同源校验。通过返回 null，不通过返回一个 403 响应。
 *
 * 依次看这几种"可以放行"的证据：
 *   1. 浏览器自己声明 Sec-Fetch-Site: same-origin（最可靠；页面被嵌在沙箱 iframe 里时
 *      Origin 会变成 null，这时只有它能作证）
 *   2. Origin 就是 SITE_URL 里写明的地址
 *   3. Origin 的主机和请求的 Host 头一致
 *
 * 都没有就拒绝，并把请求的头打到日志里（journalctl -u blog 里能直接看到原因）。
 *
 * 注意：真正的兜底是会话 Cookie 的 SameSite=Lax —— 跨站请求根本带不上 Cookie。
 * 这里的校验是第二道防线。
 */
export function assertSameOrigin(request: Request): Response | null {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return null;

  const fetchSite = request.headers.get('sec-fetch-site');
  // 浏览器自己填的头，网页脚本改不了
  if (fetchSite === 'same-origin') return null;

  let origin = request.headers.get('origin');
  if (!origin) {
    // 个别老浏览器在表单提交时不带 Origin，退而看 Referer
    const referer = request.headers.get('referer');
    if (referer) {
      try {
        origin = new URL(referer).origin;
      } catch {
        origin = null;
      }
    }
  }

  let reason: string;
  if (fetchSite === 'cross-site') {
    reason = '浏览器声明这是跨站请求';
  } else if (!origin) {
    reason = '请求里既没有 Origin 也没有 Referer';
  } else if (origin === 'null') {
    reason = 'Origin 是 null（页面在沙箱 iframe 里，或者来自本地文件）';
  } else if (configuredOrigins().has(origin) || sameHost(request, origin)) {
    return null;
  } else {
    reason = 'Origin ' + origin + ' 既不在 SITE_URL 里，也不是请求的 Host';
  }

  console.warn(
    '[guard] 拒绝写请求：' + reason,
    JSON.stringify({
      origin: request.headers.get('origin'),
      referer: request.headers.get('referer'),
      host: request.headers.get('host'),
      forwardedHost: request.headers.get('x-forwarded-host'),
      forwardedProto: request.headers.get('x-forwarded-proto'),
      fetchSite,
      siteUrl: process.env.SITE_URL ?? null,
    }),
  );
  return Response.json({ error: '来源不被信任' }, { status: 403, headers: noStore });
}

// ---------- 登录限流 ----------
// 同一个 IP 15 分钟内失败 5 次就暂时不让试了。状态只在进程内存里，重启即清零。

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const failures = new Map<string, number[]>();

/** 客户端 IP。只用来限流，所以信任反向代理写进来的 X-Forwarded-For */
export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

/** 现在还能不能试密码；不能的话 retryAfter 是还要等多少秒 */
export function checkLoginRate(key: string, now: number = Date.now()): { ok: boolean; retryAfter: number } {
  const recent = (failures.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  failures.set(key, recent);
  if (recent.length < MAX_FAILURES) return { ok: true, retryAfter: 0 };
  const oldest = recent[0];
  return { ok: false, retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000)) };
}

export function recordLoginFailure(key: string, now: number = Date.now()): void {
  const recent = (failures.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  recent.push(now);
  failures.set(key, recent);
}

export function clearLoginFailures(key: string): void {
  failures.delete(key);
}
