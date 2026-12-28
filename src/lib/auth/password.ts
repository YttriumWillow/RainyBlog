/**
 * 密码校验：scrypt 哈希。
 *
 * 服务器上不存明文密码，只存 ADMIN_PASSWORD_HASH（由 scripts/hash-password.mjs 生成）。
 * 格式：scrypt:<盐的十六进制>:<哈希的十六进制>
 *
 * 为什么用 scrypt 而不是 sha256：sha256 太快了，拿到哈希的人可以每秒试几百万个密码；
 * scrypt 故意做得又慢又吃内存（这里的参数大约要几十毫秒、16 MB），
 * 正常登录感觉不到，但暴力破解的成本高很多。
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** scrypt 的成本参数。N 必须是 2 的幂；内存占用约等于 128 * N * r 字节 */
const N = 16384;
const r = 8;
const p = 1;
const KEYLEN = 64;

/** 把明文密码变成可以存进环境变量的字符串。salt 不传就随机生成一个 */
export function hashPassword(password: string, salt: Buffer = randomBytes(16)): string {
  const hash = scryptSync(password, salt, KEYLEN, { N, r, p });
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

/**
 * 校验密码。
 * timingSafeEqual：逐字节比较两个缓冲区，耗时和内容无关 ——
 * 用普通的 === 比较的话，攻击者能靠"比较花了多久"猜出前缀对了几个字节。
 */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split(':');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  // 必须先挡住"解析不出来"的十六进制：Buffer.from('zz', 'hex') 会得到空缓冲区，
  // 两个空缓冲区在 timingSafeEqual 看来是相等的 —— 不挡的话，随便写个假哈希就能登录
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
  if (saltHex.length % 2 !== 0 || hashHex.length % 2 !== 0) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  if (salt.length === 0 || expected.length === 0) return false;

  const actual = scryptSync(password, salt, expected.length, { N, r, p });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
