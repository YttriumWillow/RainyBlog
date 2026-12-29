/**
 * 文章 frontmatter 的校验规则 —— 全站唯一的一份。
 *
 * 以前这份 schema 在 src/content.config.ts 里，由 astro:content 在构建时使用；
 * 改成按需渲染后内容不再经过 astro:content，所以搬到这里，
 * 由运行时加载器（posts.ts）和后台写入（write.ts）共用。
 *
 * 用 zod 而不是手写 if：它一边校验一边给出类型，
 * z.infer<typeof postSchema> 就是下面 PostData 的来源。
 */
import { z } from 'astro/zod';
import { isImageSource } from '../images';

/** 写作后台可能把没填的字段写成空串或 null，这里一律当成"没写" */
const blank = (v: unknown) => (v === '' || v === null ? undefined : v);
const optionalNumber = (min: number, max: number) =>
  z.preprocess(blank, z.number().min(min).max(max).optional());
const optionalBoolean = z.preprocess(blank, z.boolean().optional());

/** 想手动控制这本书在书架上的样子时才需要写 */
export const bookSchema = z.preprocess(
  blank,
  z
    .object({
      height: optionalNumber(0, 1),
      thickness: optionalNumber(0.4, 4),
      flat: optionalBoolean,
      lean: optionalBoolean,
    })
    .optional(),
);

export const postSchema = z.object({
  title: z.string(),
  // coerce：frontmatter 里写的是 "2026-12-04"，YAML 解析出来可能是字符串也可能是 Date，
  // 统一转成 Date 再校验
  date: z.coerce.date(),
  createdAt: z.preprocess(blank, z.coerce.date().optional()),
  publishedAt: z.preprocess(blank, z.coerce.date().optional()),
  updatedAt: z.preprocess(blank, z.coerce.date().optional()),
  publishAt: z.preprocess(blank, z.coerce.date().optional()),
  visibility: z.enum(['public', 'private', 'unlisted']).optional(),
  category: z.string(),
  series: z.preprocess(v => typeof v === 'string' && !v.trim() ? undefined : blank(v), z.string().trim().max(80).optional()),
  volume: z.preprocess(v => {
    if (v === '' || v === null || v === undefined) return undefined;
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
    return v;
  }, z.number().int().min(1).max(9999).optional()),
  tags: z.array(z.string()).default([]),
  description: z.string().optional(),
  hero: z.preprocess(blank, z.string().trim().refine(isImageSource, '头图请使用站内路径或 HTTPS 图片地址').optional()),
  heroFocus: z.preprocess(blank, z.number().int().min(0).max(100).optional()),
  draft: z.boolean().default(false),
  book: bookSchema,
});

export const postFrontmatterKeys = new Set(Object.keys(postSchema.shape));
export type PostData = z.infer<typeof postSchema>;

/** zod 的错误对象 → 一行能直接显示给用户看的文字 */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'frontmatter'}：${issue.message}`)
    .join('；');
}
