/**
 * 读出后台上传的图片。
 *
 * 按需渲染后，构建期拷贝的 public/ 里没有运行期间上传的文件，所以必须走这个路由。
 * 文件名格式是严格的（时间戳-随机串.扩展名），所以可以直接当 URL 用，也能长缓存。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { APIRoute } from 'astro';
import { UPLOAD_NAME_RE, UPLOAD_TYPES, uploadsDir } from '../../lib/uploads';

export const GET: APIRoute = async ({ params, url }) => {
  const name = params.file ?? '';
  if (!UPLOAD_NAME_RE.test(name)) return new Response('Not Found', { status: 404 });

  const dir = path.resolve(uploadsDir());
  const filePath = path.resolve(dir, name);
  // 双保险：正则已经不允许出现 / 和 ，这里再确认解析后的路径确实还在上传目录里
  // （万一以后放宽了正则，也不会变成"任意文件读取"）
  if (!filePath.startsWith(dir + path.sep)) return new Response('Not Found', { status: 404 });

  try {
    // 旧版上传的文件可能只有原图。
    const preview = url.searchParams.get('preview') === '1'
      ? await readFile(path.join(dir, 'previews', name + '.webp')).catch(() => null)
      : null;
    const data = preview ?? await readFile(filePath);
    return new Response(data, {
      headers: {
        'content-type': preview ? 'image/webp' : UPLOAD_TYPES[path.extname(name).toLowerCase()],
        'content-length': String(data.byteLength),
        // 文件名带时间戳和随机串，内容不会再变，可以放心缓存一年
        'cache-control': 'public, max-age=31536000, immutable',
        // nosniff：不让浏览器把图片"猜"成 HTML 或脚本
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
};
