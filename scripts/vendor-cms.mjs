// 把 Sveltia CMS 的浏览器包从 node_modules 拷到 public/admin/。
// 这样写作后台完全由自己的服务器提供，不依赖任何 CDN。
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@sveltia', 'cms', 'dist');
const dest = join(root, 'public', 'admin');

if (!existsSync(src)) {
  console.error('找不到 @sveltia/cms，请先运行 npm install');
  process.exit(1);
}

await cp(join(src, 'sveltia-cms.js'), join(dest, 'sveltia-cms.js'));

// 分包可能带子目录；只拷 .js，跳过体积很大的 .js.map
let count = 0;
async function copyJs(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await copyJs(join(from, entry.name), join(to, entry.name));
    } else if (entry.name.endsWith('.js')) {
      await cp(join(from, entry.name), join(to, entry.name));
      count += 1;
    }
  }
}

await rm(join(dest, 'chunks'), { recursive: true, force: true });
await copyJs(join(src, 'chunks'), join(dest, 'chunks'));

console.log(`Sveltia CMS 已拷贝到 public/admin/（1 个主文件 + ${count} 个分包）`);
