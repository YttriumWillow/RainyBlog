/**
 * 文章版本历史接口：
 *   GET  /api/admin/history/?slug=<slug>            列出某篇文章的快照
 *   GET  /api/admin/history/?slug=<slug>&id=<snap>  读取并渲染某条快照详情
 *   POST /api/admin/history/                        创建快照或还原指定快照
 */
import type { APIRoute } from 'astro';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import { assertSameOrigin } from '../../../lib/auth/guard';
import {
  createSnapshot,
  listSnapshots,
  readSnapshot,
} from '../../../lib/content/history';
import { renderMarkdown } from '../../../lib/content/render';
import { readEditor, restoreArticle, RevisionConflict } from '../../../lib/content/working';

export const GET: APIRoute = async ({ url }) => {
  const slug = url.searchParams.get('slug')?.trim() ?? '';
  const id = url.searchParams.get('id')?.trim() ?? '';
  if (!slug) {
    return Response.json({ error: '缺少 slug 参数' }, { status: 400 });
  }

  try {
    if (id) {
      const snapshot = await readSnapshot(slug, id);
      const { content: body } = parseFrontmatter(snapshot.content, { frontmatter: 'remove' });
      const { html } = await renderMarkdown(body);
      return Response.json({ slug, snapshot: { ...snapshot, html } });
    }
    const snapshots = await listSnapshots(slug);
    const { revision } = await readEditor(slug);
    return Response.json({ slug, snapshots, revision });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const status = code === 'ENOENT' ? 404 : 400;
    return Response.json({ error: (error as Error).message }, { status });
  }
};

export const POST: APIRoute = async ({ request }) => {
  const denied = assertSameOrigin(request);
  if (denied) return denied;

  let body: { action?: unknown; slug?: unknown; id?: unknown; reason?: unknown; revision?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: '请求体不是 JSON' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : undefined;

  if (!slug) {
    return Response.json({ error: '缺少 slug 参数' }, { status: 400 });
  }

  try {
    if (action === 'snapshot') {
      const snapshot = await createSnapshot(slug, reason || 'manual');
      if (!snapshot) {
        return Response.json({ error: `找不到文章 ${slug}` }, { status: 404 });
      }
      return Response.json({ ok: true, snapshot });
    }
    if (action === 'restore') {
      if (!id) {
        return Response.json({ error: '缺少快照 id' }, { status: 400 });
      }
      const restored = await restoreArticle(slug, id, body.revision ?? '');
      return Response.json({ ok: true, ...restored });
    }
    return Response.json({ error: `不支持的操作：${action}` }, { status: 400 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const status = error instanceof RevisionConflict ? 409 : code === 'ENOENT' ? 404 : 400;
    return Response.json({ error: (error as Error).message }, { status });
  }
};
