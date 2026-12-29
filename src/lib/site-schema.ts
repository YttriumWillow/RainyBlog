import { z } from 'astro/zod';
import { BOOK_TONES, BOOK_WIDTHS, DECOR_KINDS } from './archive-wall/display';
import { naturalBinding } from './archive-wall/binding';
import { isImageSource } from './images';

export const standardReading = { font: 'sans' as const, size: 0, leading: 1.8, measure: 41 };
const image = z.string().trim().refine(s => !s || isImageSource(s), '请填写站内图片路径或 HTTPS 图片地址');
export function secureLink(value: string) {
  return /^https:\/\//i.test(value) && isImageSource(value) && !/\s/.test(value);
}
export function validNav(value: string) {
  return value === '/' || (value.startsWith('/') && isImageSource(value) && !/\s/.test(value)) || secureLink(value);
}
const safeKey = z.string().trim().min(1).max(120).refine(s => !['__proto__','constructor','prototype'].includes(s), '请使用其他名称');
const paper = z.object({
  tone: z.enum(BOOK_TONES).optional(),
  trim: z.enum(['plain','lines','diamond']).optional(),
  hero: z.enum(['off','original','wash','ink']).optional(),
  width: z.enum(BOOK_WIDTHS).optional(),
});
export const bindingSchema = z.object({
  density: z.number().int().min(3).max(7).default(naturalBinding.density),
  speed: z.number().min(.5).max(2).default(naturalBinding.speed),
  decor: z.enum(['mixed','none',...DECOR_KINDS]).default(naturalBinding.decor),
  seed: z.number().int().min(0).max(999999).default(0),
  defaults: paper.default({}),
  categories: z.record(safeKey, paper).default({}),
});
export const readingSchema = z.object({
  font: z.enum(['serif','sans']),
  size: z.union([z.literal(0),z.number().int().min(14).max(24)]),
  leading: z.number().min(1.4).max(2.4),
  measure: z.number().int().min(30).max(55),
});
export const customPages = z.array(z.object({
  slug: z.string().trim().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '使用小写英文、数字及中间短横线'),
  title: z.string().trim().min(1).max(160),
  body: z.string().max(160_000),
})).max(64).refine(list => new Set(list.map(p => p.slug)).size === list.length, '页面标识重复');
const contact = z.string().trim().max(1024).refine(value => !value || secureLink(value) ||
  /^[^\s<>@?&#]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,}$/.test(value), '请填写邮箱或 HTTPS 地址');
export const settingsSchema = z.object({
  title: z.string().trim().min(1,'请填写站名').max(100),
  author: z.string().trim().max(100),
  tagline: z.string().trim().max(160),
  description: z.string().trim().min(1,'请填写站点简介').max(2048),
  logo: image, avatar: image, contact,
  nav: z.array(z.object({
    label: z.string().trim().min(1).max(40),
    href: z.string().trim().refine(validNav, '导航地址应以 / 或 https:// 开头'),
  })).min(1,'请至少保留一个导航入口').max(24),
  links: z.object({github: z.string().trim().refine(s => !s || secureLink(s),'请填写 HTTPS 地址')}),
  pages: customPages,
  binding: bindingSchema,
  reading: readingSchema,
}).superRefine(({pages,nav},ctx) => {
  const slugs = new Set(pages.map(p => p.slug));
  for (const [i,item] of nav.entries()) {
    const path = item.href.split(/[?#]/)[0];
    if (path.startsWith('/p/') && !slugs.has(path.slice(3).replace(/\/$/, ''))) {
      ctx.addIssue({code:'custom', path:['nav',i,'href'], message:'导航中有已删除或尚未创建的自定义页面'});
    }
  }
});
export type Settings = z.infer<typeof settingsSchema>;
export const optionalImages = z.object({logo: image.catch(''), avatar: image.catch(''), contact: contact.catch('')});
