import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { formatIssues } from '../../../lib/content/schema';
import { galleryUpdate, readGallery, saveGallery, uploadedImages } from '../../../lib/gallery';
import { listConfigSnapshots, readConfigSnapshot } from '../../../lib/config-history';

export const GET: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get('snapshot');
    if (id) return Response.json({ snapshot: await readConfigSnapshot('gallery', id) });
    if (url.searchParams.has('history')) return Response.json({ snapshots: await listConfigSnapshots('gallery') });
    if (url.searchParams.has('uploads')) return Response.json({ uploads: await uploadedImages() });
    return Response.json(await readGallery());
  } catch {
    return Response.json({ error: '无法读取画廊或历史版本。' }, { status: 404 });
  }
};

const restore = z.object({ action: z.literal('restore'), revision: z.string().min(1), snapshotId: z.string().min(1) });
export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  const payload = await request.json().catch(() => null);
  const restoring = restore.safeParse(payload);
  const result = galleryUpdate.safeParse(payload);
  if (!restoring.success && !result.success) return Response.json({ error: formatIssues(result.error!) }, { status: 400 });
  try {
    const saved = restoring.success
      ? await saveGallery({ items: [], revision: restoring.data.revision }, restoring.data.snapshotId)
      : await saveGallery(result.data!);
    if ('error' in saved) return Response.json({ error: saved.error }, { status: saved.status });
    return Response.json(saved);
  } catch {
    return Response.json({ error: '未能写入画廊或读取历史版本，请检查内容目录权限后重试。' }, { status: 500 });
  }
};
