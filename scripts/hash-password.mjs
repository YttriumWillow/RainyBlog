// 生成后台密码的哈希，填进环境变量 ADMIN_PASSWORD_HASH。
//
// 用法：node scripts/hash-password.mjs "你的密码"
// 输出：scrypt:<盐>:<哈希>
//
// 密码只在这一刻以明文出现在你的命令行里（会进 shell 历史），生成完记得清掉历史。
// 哈希和校验的参数必须和 src/lib/auth/password.ts 保持一致（有测试盯着这件事）。
import { randomBytes, scryptSync } from 'node:crypto';

const password = process.argv[2];
if (!password) {
  console.error('用法：node scripts/hash-password.mjs "<密码>"');
  process.exit(1);
}

const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
console.log(`scrypt:${salt.toString('hex')}:${hash.toString('hex')}`);
