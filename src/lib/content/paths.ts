/**
 * 内容目录（CONTENT_DIR）路径解析 —— 全站唯一路径来源。
 *
 * 当设置了环境变量 CONTENT_DIR 时，所有可变内容都在外部目录中：
 *   <CONTENT_DIR>/posts/
 *   <CONTENT_DIR>/uploads/
 *   <CONTENT_DIR>/site.json
 *   <CONTENT_DIR>/featured.json
 *   <CONTENT_DIR>/gallery.json
 *   <CONTENT_DIR>/shelf-display.json
 *   <CONTENT_DIR>/shelf-layout.json (兼容旧版)
 *   <CONTENT_DIR>/.history/snapshots/
 *   <CONTENT_DIR>/.history/trash/
 *
 * 未设置 CONTENT_DIR 时，回退到仓库内默认路径，保证开箱即用的本地开发与单元测试。
 */
import os from 'node:os';
import path from 'node:path';

function expandHome(raw: string): string {
  const value = raw.trim();
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function resolveDir(raw: string): string {
  const expanded = expandHome(raw);
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(process.cwd(), expanded);
}

/** 返回解析后的外部 CONTENT_DIR；未配置时返回 null */
export function resolveContentDir(): string | null {
  const raw = process.env.CONTENT_DIR?.trim();
  return raw ? resolveDir(raw) : null;
}

/** 文章目录（.md 文件） */
export function postsDir(): string {
  const override = process.env.BLOG_POSTS_DIR?.trim();
  if (override) return resolveDir(override);
  const contentDir = resolveContentDir();
  return contentDir ? path.join(contentDir, 'posts') : path.resolve(process.cwd(), 'src/content/posts');
}

/** 后台上传图片目录 */
export function uploadsDir(): string {
  const override = process.env.BLOG_UPLOADS_DIR?.trim();
  if (override) return resolveDir(override);
  const contentDir = resolveContentDir();
  return contentDir ? path.join(contentDir, 'uploads') : path.resolve(process.cwd(), 'uploads');
}

/** 站点配置 site.json 路径 */
export function siteConfigPath(): string {
  const contentDir = resolveContentDir();
  return contentDir ? path.join(contentDir, 'site.json') : path.resolve(process.cwd(), 'src/data/site.json');
}

/** 精选配置 featured.json 路径 */
export function featuredConfigPath(): string {
  const contentDir = resolveContentDir();
  return contentDir ? path.join(contentDir, 'featured.json') : path.resolve(process.cwd(), 'src/data/featured.json');
}

/** 精选画廊的顺序、说明和公开状态，独立于旧的精选文章。 */
export function galleryPath(): string {
  return path.join(resolveContentDir() ?? path.resolve(process.cwd(), 'src/data'), 'gallery.json');
}

/** 初版书架的编排文件。新后台只写 shelf-display.json。 */
export function shelfLayoutPath(): string {
  const override = process.env.BLOG_SHELF_LAYOUT?.trim();
  if (override) return resolveDir(override);
  return path.join(resolveContentDir() ?? path.resolve(process.cwd(), 'src/data'), 'shelf-layout.json');
}

/** 书架陈列配置 shelf-display.json 路径 */
export function shelfDisplayPath(): string {
  const override = process.env.BLOG_SHELF_DISPLAY?.trim();
  if (override) return resolveDir(override);
  const contentDir = resolveContentDir();
  return contentDir
    ? path.join(contentDir, 'shelf-display.json')
    : path.resolve(process.cwd(), 'src/data/shelf-display.json');
}

/** 集中返回解析后的所有内容路径 */
export function resolveContentPaths() {
  return {
    contentDir: resolveContentDir(),
    postsDir: postsDir(),
    uploadsDir: uploadsDir(),
    siteConfigPath: siteConfigPath(),
    featuredConfigPath: featuredConfigPath(),
    galleryPath: galleryPath(),
    shelfDisplayPath: shelfDisplayPath(),
    shelfLayoutPath: shelfLayoutPath(),
    historyRootDir: historyRootDir(),
    historyDir: historyDir(),
    trashDir: trashDir(),
  };
}

/** 本地历史根目录（.history） */
export function historyRootDir(): string {
  const contentDir = resolveContentDir();
  if (contentDir) return path.join(contentDir, '.history');
  // 仅设置了 BLOG_POSTS_DIR（测试隔离）时，把 .history 放在临时目录下，不污染仓库
  const postsOverride = process.env.BLOG_POSTS_DIR?.trim();
  if (postsOverride) return path.join(resolveDir(postsOverride), '.history');
  return path.resolve(process.cwd(), '.history');
}

/** 文章版本快照目录（.history/snapshots） */
export function historyDir(): string {
  return path.join(historyRootDir(), 'snapshots');
}

/** 回收站目录（.history/trash） */
export function trashDir(): string {
  return path.join(historyRootDir(), 'trash');
}

/** 已发布文章的工作副本独立于公开 Markdown，可随内容同步。 */
export const contentRoot = () => path.dirname(historyRootDir());
export const workingDir = () => path.join(contentRoot(), 'working');
