import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { mathFromMarkdown } from 'mdast-util-math';
import { gfm } from 'micromark-extension-gfm';
import { math } from 'micromark-extension-math';
import type { Nodes } from 'mdast';
import { loadSiteConfig } from '../../data/site';
import { loadShelfDisplayConfig, resolveBookVisual } from '../archive-wall/config';
import { museumSource } from '../gallery';
import { isImageSource, UPLOAD_NAME_RE } from '../images';
import { resolveContentDir, uploadsDir } from '../content/paths';
import { scanPosts, type Post } from '../content/posts';
import { canRead, isListed, publicationTime } from '../content/publication';
import { extractLinks, internalPostId } from '../content/relations';
import type { PostData } from '../content/schema';
import { linkCatalog } from '../content/wiki';
import { workingStates } from '../content/working';
import { defaultFileName } from '../content/write';

export interface PublishIssue {
  field: 'description' | 'hero' | 'cover' | 'body' | 'volume';
  message: string;
  reference?: string;
  line?: number;
}

const LIMIT = 50;
interface ImageReference { source: string; line: number }

function srcsetSources(value: string) {
  const sources = [];
  let rest = value.trim();
  while (rest) {
    const source = /^\S+/.exec(rest)![0];
    sources.push(source.replace(/,+$/, ''));
    rest = rest.slice(source.length);
    if (!source.endsWith(',')) {
      const split = rest.indexOf(',');
      rest = split < 0 ? '' : rest.slice(split + 1);
    }
    rest = rest.trim();
  }
  return sources;
}

export function extractImages(body: string) {
  if (!body.includes('![') && !body.includes('<')) return [];
  const refs: ImageReference[] = [];
  const definitions = new Map<string, string>();
  const indirect: Array<{ id: string; line: number }> = [];
  const tree = fromMarkdown(body, {
    extensions: [gfm(), math()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
  function visit(node: Nodes) {
    const line = node.position?.start.line ?? 1;
    if (node.type === 'image') refs.push({ source: node.url, line });
    if (node.type === 'imageReference') indirect.push({ id: node.identifier, line });
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'html') {
      const tags = /<!--[^]*?(?:-->|$)|<(pre|code|script|style|textarea)\b[^>]*>[^]*?<\/\1\s*>|<(?:img|source)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
      for (const match of node.value.matchAll(tags)) {
        if (!/^<(?:img|source)\b/i.test(match[0])) continue;
        const at = line + (node.value.slice(0, match.index).match(/\n/g)?.length ?? 0);
        const attributes = /([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        const seen = new Set<string>();
        for (const item of match[0].slice(1).matchAll(attributes)) {
          const name = item[1].toLowerCase();
          if ((name !== 'src' && name !== 'srcset') || seen.has(name)) continue;
          seen.add(name);
          const value = (item[2] ?? item[3] ?? item[4] ?? '').trim().replace(/&amp;/gi, '&');
          const sources = name === 'src' ? [value] : srcsetSources(value);
          for (const source of sources) if (source) refs.push({ source, line: at });
        }
      }
    }
    if ('children' in node) {
      let raw = '';
      for (const child of node.children) {
        if (raw) {
          if (child.type === 'html' && child.value.toLowerCase() === '</' + raw + '>') raw = '';
          continue;
        }
        if (child.type === 'html') {
          const start = /^<(pre|code|script|style|textarea)\b[^>]*>$/i.exec(child.value);
          if (start) { raw = start[1].toLowerCase(); continue; }
        }
        visit(child);
      }
    }
  }
  visit(tree);
  for (const { id, line } of indirect) {
    const source = definitions.get(id);
    if (source) refs.push({ source, line });
  }
  return refs.sort((a, b) => a.line - b.line);
}

/** Resolve URLs as a reader would, using only the configured site origins and request origin. */
function localUrl(source: string, id: string, origins: ReadonlySet<string>) {
  if (!source || /^[?#]/.test(source)) return;
  try {
    const url = new URL(source, new URL('/posts/' + encodeURIComponent(id) + '/', origins.values().next().value));
    if (origins.has(url.origin) && /^https?:$/.test(url.protocol)) return url;
  } catch { /* malformed links are handled by their article route if identifiable */ }
}

async function hasFile(root: string, names: string[]) {
  try {
    const [base, file] = await Promise.all([realpath(root), realpath(path.join(root, ...names))]);
    const relative = path.relative(base, file);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) return false;
    return (await stat(file)).isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}

export async function localImageExists(pathname: string, staticRoot: string) {
  let names: string[];
  try { names = pathname.slice(1).replace(/\/$/, '').split('/').map(decodeURIComponent); }
  catch { return false; }
  if (names.some(name => !name || name === '.' || name === '..' || /[/\\\u0000-\u001f:\u007f]/.test(name))) return false;
  if (names[0] === 'uploads') return names.length === 2 && UPLOAD_NAME_RE.test(names[1]) && await hasFile(uploadsDir(), names.slice(1));
  if (await hasFile(staticRoot, names)) return true;
  const root = resolveContentDir();
  return !!root && names.length === 2 && !!museumSource('/' + names.join('/')) && await hasFile(path.join(root, 'artwork'), names.slice(1));
}

type CheckedPost = Pick<Post, 'id' | 'data'>;
interface CheckInput {
  id: string;
  data: PostData;
  body: string;
  cover?: string;
  posts: CheckedPost[];
  origins: ReadonlySet<string>;
  pages: ReadonlySet<string>;
  activeAt: number;
  imageExists: (pathname: string) => Promise<boolean>;
}

export async function checkPublication(input: CheckInput) {
  const { id, data, body, cover, posts, origins, pages, activeAt, imageExists } = input;
  const issues: PublishIssue[] = [];
  const seen = new Set<string>();
  let omitted = 0;
  function add(issue: PublishIssue) {
    const key = JSON.stringify(issue);
    if (seen.has(key)) return;
    seen.add(key);
    if (issues.length < LIMIT) issues.push(issue);
    else omitted++;
  }

  if (!data.description?.trim()) add({ field: 'description', message: '摘要为空。' });
  if (data.series && data.volume !== undefined && isListed(data, activeAt)) {
    const conflict = posts.some(post => post.id !== id && isListed(post.data, activeAt) &&
      post.data.series === data.series && post.data.volume === data.volume);
    if (conflict) add({ field: 'volume', message: '此系列已有文章使用相同卷号。公开书目会自动分配编号。',
      reference: data.series + ' · 第 ' + data.volume + ' 卷' });
  }

  const links = extractLinks(body);
  if (links.length) {
    // 正式版正文的维基引用只解析公开书目，普通文章链接也可以指向仅链接可见的文章。
    const entries = [...posts.filter(post => post.id !== id), { id, data }];
    const catalog = linkCatalog(entries.filter(post => isListed(post.data, activeAt))
      .map(post => ({ id: post.id, title: post.data.title })));
    const direct = new Set(entries.filter(post => canRead(post.data, activeAt)).map(post => post.id));
    for (const { target, line, kind } of links) {
      let message: string | undefined;
      if (kind === 'wiki') {
        const result = catalog.lookup(target);
        if (!result) message = result === null ? '引用标题重复，请使用文章文件名。' : '站内引用无法在公开书目中解析。';
      } else {
        const url = localUrl(target, id, origins);
        if (!url) continue;
        const article = internalPostId(url.href, id, url.origin);
        if (article !== undefined && !direct.has(article)) message = '文章链接在发布时无法访问。';
        if (url.pathname.startsWith('/p/') && !pages.has(url.pathname.slice(3).replace(/\/$/, ''))) {
          message = '自定义页面链接无法访问。';
        }
      }
      if (message) add({ field: 'body', message, reference: target.slice(0, 300), line });
    }
  }

  const images: Array<{ field: 'hero' | 'cover' | 'body'; source: string; line?: number }> = [];
  if (data.hero) images.push({ field: 'hero', source: data.hero });
  if (cover && cover !== data.hero) images.push({ field: 'cover', source: cover });
  for (const image of extractImages(body)) images.push({ field: 'body', ...image });
  const checked = new Map<string, Promise<boolean>>();
  // 分批检查唯一地址，控制长文同时打开的文件数。
  for (let start = 0; start < images.length; start += 16) {
    const problems = await Promise.all(images.slice(start, start + 16).map(async image => {
      const pathname = localUrl(image.source, id, origins)?.pathname;
      if (!pathname) return;
      if (!checked.has(pathname)) checked.set(pathname, imageExists(pathname));
      if (await checked.get(pathname)) return;
      return { field: image.field, message: '站内图片文件不存在。', reference: image.source.slice(0, 300), line: image.line };
    }));
    for (const problem of problems) if (problem) add(problem);
  }
  return { issues, omitted };
}

export async function loadPublishCheck(data: PostData, body: string, options: {
  postId: string; fileName: string; origin: string; staticRoot: string;
}) {
  const id = options.postId || options.fileName || defaultFileName(data.title, data.date);
  const now = Date.now();
  const activeAt = Math.max(now, publicationTime(data));
  const [{ posts }, { config }, site] = await Promise.all([scanPosts(), loadShelfDisplayConfig(), loadSiteConfig()]);
  const existingCover = posts.find(post => post.id === id)?.extraFrontmatter?.cover;
  const cover = typeof existingCover === 'string' && isImageSource(existingCover.trim()) ? { src: existingCover.trim() } : undefined;
  const visual = resolveBookVisual({
    id, title: data.title, category: data.category, cover, hero: data.hero, heroFocus: data.heroFocus, words: 0,
    indexInBay: 0, bayIndex: 0, bayLength: 1, binding: site.binding,
    override: Object.hasOwn(config.books, id) ? config.books[id] : undefined,
  });
  const scheduled = activeAt > now ? await workingStates() : undefined;
  const anticipated = posts.map(post => {
    const work = scheduled?.get(post.id);
    return work && !work.conflict && !work.data.draft && publicationTime(work.data) <= activeAt
      ? { id: post.id, data: work.data } : post;
  });
  const origins = new Set([options.origin]);
  for (const value of (process.env.SITE_URL ?? '').split(',')) {
    try { origins.add(new URL(value.trim()).origin); } catch { /* empty or invalid configuration */ }
  }
  return checkPublication({
    id, data, body, cover: visual.cover?.src, posts: anticipated, origins, activeAt,
    pages: new Set((site.pages ?? []).map(page => page.slug)),
    imageExists: pathname => localImageExists(pathname, options.staticRoot),
  });
}
