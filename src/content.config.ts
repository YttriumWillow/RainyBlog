import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';

/** 写作后台可能把没填的字段写成空串或 null，这里一律当成"没写" */
const blank = (v: unknown) => (v === '' || v === null ? undefined : v);
const optionalNumber = (min: number, max: number) =>
  z.preprocess(blank, z.number().min(min).max(max).optional());
const optionalBoolean = z.preprocess(blank, z.boolean().optional());

const posts = defineCollection({
  loader: glob({ pattern: '**/[^_]*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    category: z.string(),
    tags: z.array(z.string()).default([]),
    description: z.string().optional(),
    draft: z.boolean().default(false),
    // 想手动控制这本书在书架上的样子时才需要写
    book: z.preprocess(
      blank,
      z
        .object({
          height: optionalNumber(0, 1),
          thickness: optionalNumber(0.4, 4),
          flat: optionalBoolean,
          lean: optionalBoolean,
        })
        .optional(),
    ),
  }),
});

export const collections = { posts };
