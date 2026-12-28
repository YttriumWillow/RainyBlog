#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv, resolveLocalDir } from './publish.mjs';
import { withContentLock } from './content-lock.mjs';
import { applyStore, changes, decodeBackup, encodeBackup, fingerprint, readStore, storePaths, validateFiles } from './content-store.mjs';

const args = process.argv.slice(2);
const root = process.cwd();
const env = loadEnv(root);
const location = env.CONTENT_DIR?.trim();
const store = storePaths(location ? resolveLocalDir(location, root) : root, !location);
const overrides = { BLOG_POSTS_DIR:'posts', BLOG_UPLOADS_DIR:'uploads', BLOG_SHELF_DISPLAY:'shelf-display.json', BLOG_SHELF_LAYOUT:'shelf-layout.json' };
for (const [key, group] of Object.entries(overrides)) {
  if (env[key]?.trim()) store.locations[group] = resolveLocalDir(env[key], root);
}
async function main() {
  if (args.includes('--help')) {
    console.log('npm run backup -- [文件名.rainy.gz]\nnpm run backup -- --restore 备份.rainy.gz [--replace] [--apply]');
    return;
  }
  const restore = args[0] === '--restore';
  const target = args[restore ? 1 : 0] || (!restore && 'rainy-' + Date.now() + '.rainy.gz');
  if (!target || !target.endsWith('.rainy.gz') || (restore ? args.slice(2).some(a=>!['--apply','--replace'].includes(a)) : args.length > 1)) {
    throw new Error('请检查备份参数，使用 --help 查看命令');
  }
  const before = await withContentLock(store.root, () => readStore(store));
  if (!restore) {
    await writeFile(path.resolve(target), await encodeBackup(before), { flag: 'wx', mode: 0o600 });
    console.log('已导出 ' + before.size + ' 个文件到 ' + path.resolve(target));
    return;
  }
  const incoming = await decodeBackup(await readFile(target));
  const next = args.includes('--replace') ? incoming : new Map([...before, ...incoming]);
  validateFiles(next);
  const plan = changes(before,next);
  for (const change of plan) console.log(change.action,change.name);
  if (!args.includes('--apply')) {
    console.log('预览完成，共 ' + plan.length + ' 处变化。确认后加 --apply。');
    return;
  }
  const result = await applyStore(store,next,fingerprint(before));
  console.log('已恢复 ' + result.count + ' 项',result.backup ? '回退点 ' + result.backup : '');
}
main().catch(error=>{ console.error(error.message); process.exitCode=1; });
