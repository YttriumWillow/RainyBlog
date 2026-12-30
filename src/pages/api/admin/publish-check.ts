import path from 'node:path';
import type { APIRoute } from 'astro';
import { parsePostForm, readPostForm } from '../../../lib/admin/form';
import { loadPublishCheck } from '../../../lib/admin/publish-check';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { checkFileName } from '../../../lib/content/files';

const headers = { 'Cache-Control': 'private, no-store' };
const MAX_CHARS = 2_000_000;

export const POST: APIRoute = async ({ request, url }) => {
  const denied = requireAdminApi(request) ?? assertSameOrigin(request);
  if (denied) return denied;
  if (Number(request.headers.get('content-length')) > 10 * MAX_CHARS) {
    return Response.json({ error: '正文太长，暂时无法检查。' }, { status: 413, headers });
  }
  let form: FormData;
  try { form = await request.formData(); }
  catch { return Response.json({ error: '无法读取待发布内容。' }, { status: 400, headers }); }
  const values = readPostForm(form);
  const postId = String(form.get('postId') ?? '');
  if (values.body.length > MAX_CHARS) {
    return Response.json({ error: '正文太长，暂时无法检查。' }, { status: 413, headers });
  }
  if ([postId, values.fileName].some(id => id && checkFileName(id))) {
    return Response.json({ error: '请先核对文章文件名。' }, { status: 400, headers });
  }
  const parsed = parsePostForm({ ...values, draft: false });
  if (!parsed.ok) return Response.json({ error: parsed.errors.join(' ') }, { status: 400, headers });
  const origin = request.headers.get('origin');
  try {
    const result = await loadPublishCheck(parsed.data, values.body, {
      postId, fileName: values.fileName, origin: origin && URL.canParse(origin) ? new URL(origin).origin : url.origin,
      staticRoot: path.resolve(import.meta.env.DEV ? 'public' : 'dist/client'),
    });
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: '暂时无法检查此版本。' }, { status: 500, headers });
  }
};
