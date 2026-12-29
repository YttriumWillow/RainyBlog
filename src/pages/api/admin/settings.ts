import type { APIRoute } from 'astro';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { readSettings, updateSettings } from '../../../lib/admin/settings';
import { readConfigSnapshot, listConfigSnapshots } from '../../../lib/config-history';

export const GET: APIRoute = async ({ request, url }) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const snapshot = url.searchParams.get('snapshot');
    if (snapshot) return Response.json({snapshot: await readConfigSnapshot('settings', snapshot)});
    if (url.searchParams.has('history')) return Response.json({snapshots: await listConfigSnapshots('settings')});
    return Response.json(await readSettings());
  } catch {
    return Response.json({error:'无法读取设置版本。'}, {status:404});
  }
};

export const POST: APIRoute = async ({request}) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  const data = await request.json().catch(() => null);
  if (typeof data?.revision !== 'string' || !data.revision) return Response.json({error:'请刷新设置后再保存。'}, {status:428});
  if (data.action !== undefined && (data.action !== 'restore' || typeof data.snapshotId !== 'string' || !data.snapshotId)) {
    return Response.json({error:'请选择要恢复的设置版本。'}, {status:400});
  }
  try {
    const result = await updateSettings(data.config, data.revision, data.action === 'restore' ? data.snapshotId : undefined);
    return Response.json(result, {status: 'error' in result ? result.status : 200});
  } catch {
    return Response.json({error:'设置未写入，请核对内容目录权限、现有配置和历史版本。'}, {status:409});
  }
};
