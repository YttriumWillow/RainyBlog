#!/usr/bin/env node
// 由 SSH 在服务器应用目录中调用。只收发白名单内的可变内容，不携带本机历史或配置密钥。
import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { withContentLock } from './content-lock.mjs';
import { MAX_BACKUP, applyStore, decodeBackup, encodeBackup, readStore, storePaths } from './content-store.mjs';

async function main() {
  const [mode, root, expected] = process.argv.slice(2);
  if (!root || !path.isAbsolute(root) || path.resolve(root) === path.parse(root).root ||
    !(await lstat(path.join(root,'posts'))).isDirectory()) throw new Error('云端内容目录未初始化，请检查 DEPLOY_CONTENT_DIR');
  const store = storePaths(root);
  if (mode === 'export') {
    const files = await withContentLock(root, () => readStore(store,false));
    process.stdout.write(await encodeBackup(files));
    return;
  }
  if (mode !== 'apply' || !/^[0-9a-f]{64}$/.test(expected)) throw new Error('缺少已核对的云端版本');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_BACKUP) throw new Error('传输超出大小上限');
    chunks.push(chunk);
  }
  const files = await decodeBackup(Buffer.concat(chunks),false);
  const result = await applyStore(store, files, expected, false);
  process.stdout.write(JSON.stringify(result));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
