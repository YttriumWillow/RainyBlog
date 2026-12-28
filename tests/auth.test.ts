import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminEnabled,
  assertSameOrigin,
  checkLoginRate,
  clearLoginFailures,
  recordLoginFailure,
} from '../src/lib/auth/guard';
import { hashPassword, verifyPassword } from '../src/lib/auth/password';
import {
  clearSessionCookieHeader,
  createSessionToken,
  readCookie,
  sessionCookieHeader,
  verifySessionToken,
} from '../src/lib/auth/session';

const SECRET = 'x'.repeat(48);

afterEach(() => {
  delete process.env.SESSION_SECRET;
  delete process.env.NODE_ENV;
  delete process.env.COOKIE_SECURE;
  delete process.env.SITE_URL;
  delete process.env.ADMIN_ENABLED;
});

describe('后台开关（ADMIN_ENABLED）', () => {
  it('默认启用；设 ADMIN_ENABLED=0 时关闭', () => {
    delete process.env.ADMIN_ENABLED;
    expect(adminEnabled()).toBe(true);
    process.env.ADMIN_ENABLED = '1';
    expect(adminEnabled()).toBe(true);
    process.env.ADMIN_ENABLED = '0';
    expect(adminEnabled()).toBe(false);
  });
});

describe('同源校验（CSRF 防护）', () => {
  const write = (headers: Record<string, string>) =>
    new Request('http://localhost:4321/api/admin/preview/', { method: 'POST', headers });

  // 拒绝时会打一条警告日志，测试里把它静音
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('读请求不校验', () => {
    expect(assertSameOrigin(new Request('http://localhost:4321/', { method: 'GET' }))).toBeNull();
  });

  it('浏览器声明 same-origin 就放行（Origin 是 null 也行）', () => {
    const denied = assertSameOrigin(write({ origin: 'null', 'sec-fetch-site': 'same-origin', host: 'blog.example.com' }));
    expect(denied).toBeNull();
  });

  it('Origin 等于 SITE_URL 就放行', () => {
    process.env.SITE_URL = 'https://blog.example.com';
    expect(assertSameOrigin(write({ origin: 'https://blog.example.com', host: '127.0.0.1:4321' }))).toBeNull();
  });

  it('Origin 的主机和 Host 头一致就放行（任何主机名都行）', () => {
    expect(assertSameOrigin(write({ origin: 'http://192.168.1.5:4321', host: '192.168.1.5:4321' }))).toBeNull();
    expect(
      assertSameOrigin(
        write({ origin: 'https://tunnel.example.com', 'x-forwarded-host': 'tunnel.example.com', host: '127.0.0.1:4321' }),
      ),
    ).toBeNull();
  });

  it('反代说明了真实协议时，协议必须一致', () => {
    const denied = assertSameOrigin(
      write({ origin: 'http://blog.example.com', host: 'blog.example.com', 'x-forwarded-proto': 'https' }),
    );
    expect(denied).not.toBeNull();
  });

  it('别的主机、跨站请求、没有 Origin、Origin 为 null 都拒绝', () => {
    expect(assertSameOrigin(write({ origin: 'https://evil.example', host: 'blog.example.com' }))).not.toBeNull();
    expect(
      assertSameOrigin(write({ origin: 'https://blog.example.com', host: 'blog.example.com', 'sec-fetch-site': 'cross-site' })),
    ).not.toBeNull();
    expect(assertSameOrigin(write({ host: 'blog.example.com' }))).not.toBeNull();
    expect(assertSameOrigin(write({ origin: 'null', host: 'blog.example.com' }))).not.toBeNull();
  });
});

describe('密码（scrypt）', () => {
  it('自己生成的哈希能校验通过，密码错了不行', () => {
    const stored = hashPassword('正确的密码');
    expect(stored.startsWith('scrypt:')).toBe(true);
    expect(verifyPassword('正确的密码', stored)).toBe(true);
    expect(verifyPassword('错误的密码', stored)).toBe(false);
  });

  it('同一个密码两次加盐不同，哈希也不同', () => {
    expect(hashPassword('abc')).not.toBe(hashPassword('abc'));
  });

  it('格式不对的哈希一律拒绝', () => {
    expect(verifyPassword('abc', '')).toBe(false);
    expect(verifyPassword('abc', 'plain:abc')).toBe(false);
    expect(verifyPassword('abc', 'scrypt:zz:zz')).toBe(false);
  });

  it('scripts/hash-password.mjs 生成的哈希和校验逻辑对得上', () => {
    const output = execFileSync('node', ['scripts/hash-password.mjs', '脚本生成的密码'], {
      cwd: path.resolve(import.meta.dirname, '..'),
      encoding: 'utf8',
    }).trim();
    expect(verifyPassword('脚本生成的密码', output)).toBe(true);
    expect(verifyPassword('别的密码', output)).toBe(false);
  });
});

describe('会话（签名 Cookie）', () => {
  it('签发的令牌能验回来', () => {
    process.env.SESSION_SECRET = SECRET;
    const payload = verifySessionToken(createSessionToken('admin'));
    expect(payload?.sub).toBe('admin');
  });

  it('改了令牌内容、换了密钥、过期了都当作没登录', () => {
    process.env.SESSION_SECRET = SECRET;
    const token = createSessionToken('admin');

    // 篡改：把用户名换掉（签名对不上）
    const [body, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'hacker', iat: 0, exp: 9e9 })).toString('base64url');
    expect(verifySessionToken(forged + '.' + signature)).toBeNull();
    expect(verifySessionToken(body + '.x')).toBeNull();
    expect(verifySessionToken(undefined)).toBeNull();

    // 换密钥
    process.env.SESSION_SECRET = 'y'.repeat(48);
    expect(verifySessionToken(token)).toBeNull();

    // 过期
    process.env.SESSION_SECRET = SECRET;
    const old = createSessionToken('admin', Date.now() - 8 * 24 * 60 * 60 * 1000);
    expect(verifySessionToken(old)).toBeNull();
  });

  it('公开页在会话配置移除后把旧 Cookie 当作未登录', () => {
    process.env.SESSION_SECRET = SECRET;
    const previous = createSessionToken('admin');
    delete process.env.SESSION_SECRET;
    expect(verifySessionToken(previous)).toBeNull();
    process.env.SESSION_SECRET = 'too short';
    expect(verifySessionToken(previous)).toBeNull();
  });

  it('没有配置 SESSION_SECRET（或者太短）就抛错，而不是放行', () => {
    expect(() => createSessionToken('admin')).toThrow(/SESSION_SECRET/);
    process.env.SESSION_SECRET = '太短';
    expect(() => createSessionToken('admin')).toThrow(/SESSION_SECRET/);
  });

  it('Cookie 头：生产环境带 Secure，本地调试可以关掉', () => {
    process.env.SESSION_SECRET = SECRET;
    process.env.NODE_ENV = 'production';
    expect(sessionCookieHeader('token')).toContain('; Secure');
    expect(sessionCookieHeader('token')).toContain('HttpOnly');
    expect(sessionCookieHeader('token')).toContain('SameSite=Lax');
    process.env.COOKIE_SECURE = '0';
    expect(sessionCookieHeader('token')).not.toContain('Secure');
    expect(clearSessionCookieHeader()).toContain('Max-Age=0');
  });

  it('从 Cookie 头里读出指定的名字', () => {
    expect(readCookie('a=1; blog_session=abc; b=2', 'blog_session')).toBe('abc');
    expect(readCookie('a=1', 'blog_session')).toBeUndefined();
    expect(readCookie(null, 'blog_session')).toBeUndefined();
  });
});

describe('登录限流', () => {
  it('15 分钟内失败 5 次之后，正确的密码也不让试了', () => {
    const key = 'test-ip';
    clearLoginFailures(key);
    for (let i = 0; i < 5; i++) {
      expect(checkLoginRate(key).ok).toBe(true);
      recordLoginFailure(key);
    }
    const blocked = checkLoginRate(key);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(15 * 60);

    // 窗口过去了就又可以试了
    const later = Date.now() + 16 * 60 * 1000;
    expect(checkLoginRate(key, later).ok).toBe(true);
    clearLoginFailures(key);
  });

  it('成功登录会清零', () => {
    const key = 'test-ip-2';
    clearLoginFailures(key);
    recordLoginFailure(key);
    recordLoginFailure(key);
    clearLoginFailures(key);
    expect(checkLoginRate(key).ok).toBe(true);
  });
});
