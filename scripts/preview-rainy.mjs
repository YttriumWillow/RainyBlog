/** 仅在本机预览几种装帧、头图和提示块。不会写入工作区原文或用户的 CONTENT_DIR。 */
import { dev } from 'astro';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const cache = resolve('node_modules');
const demo = mkdtempSync(join(cache, '.rainy-preview-'));
process.once('exit', () => {
  if (dirname(demo) === cache && basename(demo).startsWith('.rainy-preview-')) {
    rmSync(demo, { recursive: true, force: true });
  }
});

const posts = join(demo, 'posts');
mkdirSync(posts);
if (existsSync('src/content/posts')) cpSync('src/content/posts', posts, { recursive: true });
if (!readdirSync(posts).some(name => name.endsWith('.md'))) {
  for (const [index, title] of ['雨后散步', '一本书的装帧', '在纸上画一座城', '两行代码', '写作与整理', '记录一场雨'].entries()) {
    const category = index < 3 ? '随笔' : '笔记';
    writeFileSync(join(posts, 'sample-' + index + '.md'), [
      '---', 'title: ' + title, 'date: 2020-01-0' + (index+1), 'category: ' + category,
      '---', '', '> [!TIP]', '> 这是临时预览。登录正式后台可以建立自己的书架。', '',
    ].join('\n'));
  }
}
for (const name of ['gallery.json', 'shelf-layout.json']) {
  const file = join('src/data', name);
  if (existsSync(file)) copyFileSync(file, join(demo, name));
}

const picture = id => `/gallery/cma-${id}.jpg`;
const books = {};
function example(id, hero, focus, cover) {
  const path = join(posts, id + '.md');
  if (!existsSync(path) || !existsSync('public' + picture(hero)) || !existsSync('public' + cover.src)) return;
  const source = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  const divider = source.indexOf('\n---\n');
  if (divider < 0 || /^hero:/m.test(source.slice(0, divider))) return;
  const head = source.slice(0, divider);
  let body = source.slice(divider);
  if (id === 'demo-04-three-line-art') {
    body = body.replace('\n窗口尺寸变化时记得更新', '\n> [!IMPORTANT]\n> 窗口尺寸变化时记得更新');
  }
  writeFileSync(path, `${head}\nhero: ${picture(hero)}\nheroFocus: ${focus}${body}`);
  books[id] = { cover };
}
example('demo-04-three-line-art', 136510, 35, { src: picture(103244), style: 'ink', focus: 32 });
example('demo-08-rainy-bookstore', 152490, 56, { src: picture(135310), style: 'wash' });
example('demo-03-astro-blog', 95272, 46, { src: picture(111654), fit: 'contain' });

const display = join(demo, 'shelf-display.json');
writeFileSync(display, JSON.stringify({ books, autoDecor: true }));
const host = '127.0.0.1';
const port = 4392;
const site = `http://${host}:${port}`;
Object.assign(process.env, {
  ADMIN_ENABLED: '0', SITE_URL: site, CONTENT_DIR: demo, BLOG_POSTS_DIR: posts,
  BLOG_UPLOADS_DIR: resolve('uploads'), BLOG_SHELF_LAYOUT: join(demo, 'shelf-layout.json'),
  BLOG_SHELF_DISPLAY: display,
});
await dev({
  site,
  server: { host, port },
  devToolbar: { enabled: false },
  vite: { cacheDir: join(demo, 'vite'), server: { strictPort: true } },
});
console.log('Rainy Blog 预览　' + site + '/' + (books['demo-04-three-line-art'] ? '?book=demo-04-three-line-art' : ''));
