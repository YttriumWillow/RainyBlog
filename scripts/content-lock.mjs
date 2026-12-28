// 后台、命令行同步和恢复共用同一把文件锁。锁内可以嵌套保存。
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const active = new AsyncLocalStorage();

/**
 * @template T
 * @param {string} root
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withContentLock(root, work) {
  const file = path.resolve(root, '.rainy.lock');
  if (active.getStore() === file) return work();
  await mkdir(root, { recursive: true });
  const until = Date.now() + 10000;
  let handle;
  while (!handle) {
    try {
      handle = await open(file, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= until) {
        const pid = await readFile(file, 'utf8').catch(() => '');
        throw new Error('内容正在保存，请稍后重试。若进程 ' + pid + ' 已停止，请检查内容目录下的 .rainy.lock');
      }
      await wait(40);
    }
  }
  try {
    await handle.writeFile(String(process.pid));
    return await active.run(file, work);
  } finally {
    await handle.close();
    await unlink(file);
  }
}
