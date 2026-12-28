/**
 * 会话：签名 Cookie。
 *
 * 不在服务器上存任何会话数据（没有表、没有文件），Cookie 里装的是
 * 「谁 + 什么时候签发 + 什么时候过期」，再附一个用 SESSION_SECRET 算出来的签名。
 * 服务器只看签名对不对，所以：
 *   - 改了 Cookie 里的任何内容，签名就对不上 → 当作没登录；
 *   - 想伪造就必须知道 SESSION_SECRET；
 *   - 换一个 SESSION_SECRET，所有人立刻掉线。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'blog_session';
/** 7 天 */
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

export interface SessionPayload {
  /** 用户名 */
  sub: string;
  /** 签发时间（秒） */
  iat: number;
  /** 过期时间（秒） */
  exp: number;
}

function configuredSecret() {
  const value = process.env.SESSION_SECRET;
  return value && value.length >= 32 ? value : undefined;
}

const sign = (data: string, key: string) => createHmac('sha256', key).update(data).digest('base64url');

/** 生成一个会话令牌：base64url(JSON) + '.' + base64url(HMAC) */
export function createSessionToken(user: string, now: number = Date.now()): string {
  const key = configuredSecret();
  if (!key) throw new Error('SESSION_SECRET 没有设置，或者短于 32 个字符');
  const seconds = Math.floor(now / 1000);
  const payload: SessionPayload = { sub: user, iat: seconds, exp: seconds + SESSION_MAX_AGE };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body, key)}`;
}

/** 验签并检查过期；任何一步不过都返回 null（当作没登录） */
export function verifySessionToken(token: string | undefined, now: number = Date.now()): SessionPayload | null {
  // 公开阅读页也会检查登录态。未配置会话密钥时忽略旧 Cookie，签发仍要求有效配置。
  if (!token) return null;
  const key = configuredSecret();
  if (!key) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body, key));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof payload.exp !== 'number' || typeof payload.sub !== 'string') return null;
    if (payload.exp * 1000 < now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** 从 Cookie 头里取出某一个 Cookie 的值 */
export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/** Secure：只在 https 下发送。线上是 Caddy 终止 TLS，所以生产环境必须开；
 *  本地 http 调试时用 COOKIE_SECURE=0 关掉，否则浏览器不会保存这个 Cookie */
function secureAttr(): string {
  if (process.env.COOKIE_SECURE === '0') return '';
  return process.env.NODE_ENV === 'production' ? '; Secure' : '';
}

export function sessionCookieHeader(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secureAttr()}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr()}`;
}
