/**
 * 站点配置：默认配置 + 可选的 <CONTENT_DIR>/site.json（按请求合并，无需构建）。
 */
import { readFile, stat } from 'node:fs/promises';
import { bindingSchema, customPages, optionalImages, readingSchema, standardReading, validNav, secureLink, type Settings } from '../lib/site-schema';
import { naturalBinding } from '../lib/archive-wall/binding';
import { siteConfigPath } from '../lib/content/paths';

export interface SiteNavItem {
  label: string;
  href: string;
}

export interface SiteConfig extends Settings {
  title: string;
  tagline: string;
  description: string;
  author: string;
  links: {
    github: string;
    [key: string]: string;
  };
  nav: SiteNavItem[];
}

export const defaultSite: SiteConfig = {
  title: 'Rainy Blog',
  logo: '', avatar: '', contact: '', pages: [],
  reading: standardReading, binding: naturalBinding,
  tagline: '',
  description: '技术、读书、随笔与生活，都放在同一座书架上。',
  author: '',
  links: {
    github: '',
  },
  nav: [
    { label: '书架', href: '/' },
    { label: '画廊', href: '/gallery/' },
    { label: '归档', href: '/archive/' },
    { label: '关于', href: '/about/' },
  ],
};

/** 静态默认配置（向后兼容直接导入 site 的调用方） */
export const site: SiteConfig = defaultSite;

let cached: { filePath: string; mtimeMs: number; size: number; config: SiteConfig } | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function mergeSiteConfig(raw: unknown): SiteConfig {
  if (!isRecord(raw)) return defaultSite;

  const links: SiteConfig['links'] = { ...defaultSite.links };
  if (isRecord(raw.links)) {
    for (const [key, val] of Object.entries(raw.links)) {
      if (typeof val === 'string' && secureLink(val) && !['__proto__','constructor','prototype'].includes(key)) links[key] = val;
    }
  }

  let nav = defaultSite.nav;
  if (Array.isArray(raw.nav)) {
    const valid = raw.nav.filter(
      (item): item is SiteNavItem =>
        isRecord(item) && typeof item.label === 'string' && typeof item.href === 'string' && validNav(item.href),
    );
    // 旧 site.json 可能保留了两个入口。只合并默认路径，保留自定义链接和顺序。
    const hasArchive = valid.some(item => /^\/archive\/?$/.test(item.href));
    const merged = valid.flatMap(item => {
      if (!/^\/tags\/?$/.test(item.href)) return [item];
      return hasArchive ? [] : [{ label: '归档', href: '/archive/' }];
    });
    if (merged.length > 0) nav = merged;
  }

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const tagline = typeof raw.tagline === 'string' ? raw.tagline.trim() : '';
  return {
    title: title && title !== 'NewBlog' ? title : defaultSite.title,
    tagline: ['一座线稿书架', '绛红档案墙'].includes(tagline) ? defaultSite.tagline : tagline,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description
        : defaultSite.description,
    author: typeof raw.author === 'string' && raw.author.trim() ? raw.author : defaultSite.author,
    links,
    nav,
    ...optionalImages.parse(raw),
    pages: customPages.catch([]).parse(raw.pages),
    reading: readingSchema.catch(standardReading).parse(raw.reading),
    binding: bindingSchema.catch(naturalBinding).parse(raw.binding),
  };
}

/**
 * 读取站点配置：若 site.json 存在则与默认配置合并；
 * 不存在或格式有误时安全回退到默认配置，不抛错。
 */
export async function loadSiteConfig(): Promise<SiteConfig> {
  const filePath = siteConfigPath();
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(filePath);
  } catch {
    cached = null;
    return defaultSite;
  }

  if (cached && cached.filePath === filePath && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return cached.config;
  }

  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'));
    const config = mergeSiteConfig(parsed);
    cached = { filePath, mtimeMs: info.mtimeMs, size: info.size, config };
    return config;
  } catch {
    cached = null;
    return defaultSite;
  }
}

/** 测试用：清理站点配置缓存 */
export function resetSiteCache(): void {
  cached = null;
}
