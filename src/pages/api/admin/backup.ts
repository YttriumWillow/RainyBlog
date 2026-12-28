import type { APIRoute } from 'astro';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { refreshContent, siteStore } from '../../../lib/content/backup';
import { withContentLock } from '../../../../scripts/content-lock.mjs';
import {
  MAX_BACKUP, applyStore, changes, decodeBackup, encodeBackup, fingerprint, readBackup, readStore, validateFiles,
} from '../../../../scripts/content-store.mjs';

function fail(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : '数据操作失败';
  return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

// 备份含私密文章和历史，永不放入公开静态目录。
export const GET: APIRoute = async ({ request, url }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const store = siteStore();
    const saved = url.searchParams.get('checkpoint');
    const bytes = saved ? await readBackup(store, saved) :
      await withContentLock(store.root, async () => encodeBackup(await readStore(store)));
    const name = saved || 'rainy-' + new Date().toISOString().replace(/[:.]/g, '-') + '.rainy.gz';
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + name + '"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    }});
  } catch (error) { return fail(error); }
};

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  try {
    if (Number(request.headers.get('content-length')) > MAX_BACKUP + 16384) return fail(new Error('文件超过上限'),413);
    const form = await request.formData();
    const action = form.get('action');
    const store = siteStore();
    const item = String(form.get('checkpoint') ?? '');
    const file = form.get('file');
    if (!item && (!(file instanceof File) || !file.size || file.size > MAX_BACKUP)) {
      return fail(new Error('请先选择小于 48 MiB 的 Rainy Blog 备份包'));
    }
    const data = item ? await readBackup(store, item) : Buffer.from(await (file as File).arrayBuffer());
    const incoming = await decodeBackup(data);
    const before = await readStore(store);
    const replace = form.get('mode') === 'replace';
    const next = replace ? incoming : new Map([...before, ...incoming]);
    validateFiles(next);
    const current = fingerprint(before);
    const target = fingerprint(next);
    if (action === 'preview') {
      const plan = changes(before, next);
      return Response.json({ current, target, changes: plan, count: incoming.size, replace });
    }
    if (action !== 'restore' || form.get('confirm') !== 'restore') return fail(new Error('请先预览，再确认恢复'));
    if (current !== form.get('current') || target !== form.get('target')) {
      return fail(new Error('备份或站点内容已改变，请重新预览'), 409);
    }
    const result = await applyStore(store, next, current);
    refreshContent();
    return Response.json(result);
  } catch (error) { return fail(error); }
};
