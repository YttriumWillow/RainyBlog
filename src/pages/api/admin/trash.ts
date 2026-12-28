/**
 * 回收站接口：
 *   GET    /api/admin/trash/            列出回收站里的文章（带 ?id= 时返回详情与预览）
 *   POST   /api/admin/trash/            一键恢复（action=restore）或彻底删除（action=purge）
 *   DELETE /api/admin/trash/            彻底删除指定记录
 */
import type { APIRoute } from 'astro';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { assertSameOrigin } from '../../../lib/auth/guard';
import {
  listTrash,
  purgeTrash,
  readTrash,
  restoreFromTrash,
} from '../../../lib/content/history';
import { renderMarkdown } from '../../../lib/content/render';

export const GET: APIRoute = async ({ url }) => {
  const id = url.searchParams.get('id')?.trim() ?? '';
  try {
    if (id) {
      const item = await readTrash(id);
      const { content: body } = parseFrontmatter(item.content, { frontmatter: 'remove' });
      const { html } = await renderMarkdown(body);
      return Response.json({ item: { ...item, html } });
    }
    const items = await listTrash();
    return Response.json({ items });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const status = code === 'ENOENT' ? 404 : 400;
    return Response.json({ error: (error as Error).message }, { status });
  }
};

export const POST: APIRoute = async ({ request }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  let body: { action?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: '请求体不是 JSON' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id) {
    return Response.json({ error: '缺少回收站条目 id' }, { status: 400 });
  }

  try {
    if (action === 'restore') {
      const restored = await restoreFromTrash(id, { allowReplace: false });
      return Response.json({ ok: true, ...restored });
    }
    if (action === 'purge') {
      const purged = await purgeTrash(id);
      return Response.json({ ok: true, ...purged });
    }
    return Response.json({ error: `不支持的操作：${action}` }, { status: 400 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const status = code === 'ENOENT' ? 404 : 400;
    return Response.json({ error: (error as Error).message }, { status });
  }
};

export const DELETE: APIRoute = async ({ request, url }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  let id = url.searchParams.get('id')?.trim() ?? '';
  if (!id) {
    try {
      const body = (await request.json()) as { id?: unknown };
      if (typeof body.id === 'string') id = body.id.trim();
    } catch {
      // ignore empty body
    }
  }
  if (!id) {
    return Response.json({ error: '缺少回收站条目 id' }, { status: 400 });
  }

  try {
    const purged = await purgeTrash(id);
    return Response.json({ ok: true, ...purged });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const status = code === 'ENOENT' ? 404 : 400;
    return Response.json({ error: (error as Error).message }, { status });
  }
};
