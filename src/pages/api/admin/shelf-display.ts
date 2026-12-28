import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import {
  createDefaultShelfDisplayConfig, loadShelfDisplayConfig, shelfDisplayRevision,
  shelfDisplayConfigSchema, updateShelfDisplayConfig,
} from '../../../lib/archive-wall/config';
import { listConfigSnapshots, readConfigSnapshot } from '../../../lib/config-history';
import { formatIssues } from '../../../lib/content/schema';

export const GET: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get('snapshot');
    if (id) return Response.json({ snapshot: await readConfigSnapshot('shelf-display', id) });
    if (url.searchParams.has('history')) return Response.json({ snapshots: await listConfigSnapshots('shelf-display') });
    const current = await loadShelfDisplayConfig();
    return Response.json({ ...current, revision: shelfDisplayRevision(current.config), problem: current.problem ?? null });
  } catch {
    return Response.json({ error: '无法读取历史版本。' }, { status: 404 });
  }
};

const envelope = z.object({
  revision: z.string().min(1),
  config: z.unknown().optional(),
  action: z.enum(['reset', 'restore']).optional(),
  snapshotId: z.string().optional(),
});

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  const payload = await request.json().catch(() => null);
  const parsed = envelope.safeParse(payload);
  if (!parsed.success) return Response.json({ error: '缺少有效版本号，请刷新页面后重试。' }, { status: 428 });
  const { revision, action, snapshotId } = parsed.data;
  if (action === 'restore' && !snapshotId) return Response.json({ error: '请选择历史版本。' }, { status: 400 });
  const value = action === 'reset' ? createDefaultShelfDisplayConfig() : parsed.data.config;
  if (action !== 'restore') {
    const valid = shelfDisplayConfigSchema.safeParse(value);
    if (!valid.success) return Response.json({ error: formatIssues(valid.error) }, { status: 400 });
  }
  try {
    const result = await updateShelfDisplayConfig(value, revision, action === 'restore' ? snapshotId : undefined);
    if ('error' in result) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true, ...result });
  } catch {
    return Response.json({ error: '无法保存陈列或读取历史版本，请检查内容目录权限与版本。' }, { status: 500 });
  }
};
