/**
 * 书架编排的读写接口（书架管理界面用）。
 *
 * GET  返回当前的编排文件内容
 * PUT  校验并保存新的编排（原子写文件），首页下一次请求就生效
 */
import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { loadShelfConfig, loadShelfLayout, shelfDefaults, shelfLayoutPath } from '../../../data/shelf';
import { assertSameOrigin } from '../../../lib/auth/guard';
import { loadPosts } from '../../../lib/content/posts';
import { atomicWrite } from '../../../lib/content/write';
import { formatIssues } from '../../../lib/content/schema';
import { categoryUrl, countWords, postUrl } from '../../../lib/posts';
import { buildShelf } from '../../../lib/shelf/layout';
import type { PostInput, ShelfLayout } from '../../../lib/shelf/types';

// ---------- 校验 ----------
// 表面的形状用 zod 查；"摆出来合不合法"（格子 id 重复、min > max……）
// 由下面那次 buildShelf 负责 —— 它和首页用的是同一个函数。

const decorKinds = [
  'plant',
  'lamp',
  'frame',
  'stack',
  'smallplant',
  'clock',
  'cup',
  'globe',
  'bookend',
] as const;
const decor = z.enum(decorKinds);

const cellSchema = z.object({
  id: z.string().min(1),
  category: z.string().optional(),
  decor: decor.optional(),
  fallback: z.boolean().optional(),
  min: z.number(),
  max: z.number(),
  open: z.array(z.enum(['left', 'right'])).optional(),
});

const structureSchema = z.object({
  rows: z.array(z.object({ h: z.number(), cells: z.array(cellSchema) })),
  niche: z.object({ id: z.string(), decor, w: z.number() }),
  slants: z.array(z.object({ row: z.number().int(), after: z.string(), w: z.number() })),
  emptyBay: z.object({ width: z.number(), count: z.number().int() }),
  decor: z.object({
    fillers: z.array(z.object({ kind: decor, width: z.number(), max: z.number().int() })),
    idle: z.object({ kinds: z.array(decor), chance: z.number() }),
  }),
});

const placementSchema = z.object({
  height: z.number().optional(),
  thickness: z.number().optional(),
  pose: z.enum(['auto', 'upright', 'lean', 'flat']).optional(),
  band: z.boolean().optional(),
  flat: z.boolean().optional(),
  lean: z.boolean().optional(),
});

const shelfLayoutSchema = z.object({
  structure: structureSchema.optional(),
  // z.record 在 zod 4 里要同时给"键"和"值"的类型
  order: z.record(z.string(), z.array(z.string())).optional(),
  books: z.record(z.string(), placementSchema).optional(),
});

export const GET: APIRoute = async () => {
  const { layout, problem } = await loadShelfLayout();
  return Response.json({ layout, problem: problem ?? null });
};

export const PUT: APIRoute = async ({ request }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: '请求体不是 JSON' }, { status: 400 });
  }

  const parsed = shelfLayoutSchema.safeParse(payload);
  if (!parsed.success) {
    return Response.json({ error: formatIssues(parsed.error) }, { status: 400 });
  }
  const layout = parsed.data as ShelfLayout;

  // 真的摆一次：摆不出来就说明这份编排有问题，别存
  try {
    const posts = await loadPosts();
    const inputs: PostInput[] = posts.map((post) => ({
      id: post.id,
      title: post.data.title,
      url: postUrl(post),
      category: post.data.category,
      date: post.data.date.toISOString(),
      words: countWords(post.body),
      tags: post.data.tags,
      description: post.data.description,
      book: post.data.book,
    }));
    buildShelf(inputs, { ...shelfDefaults, ...(layout.structure ?? {}), layout }, { categoryUrl });
  } catch (error) {
    return Response.json({ error: '书架结构不合法：' + (error as Error).message }, { status: 400 });
  }

  const filePath = shelfLayoutPath();
  await atomicWrite(filePath, JSON.stringify(layout, null, 2) + '\n');

  // 返回拼好的配置，前端可以立刻用（省一次 GET）
  const config = await loadShelfConfig();
  return Response.json({ ok: true, config });
};
