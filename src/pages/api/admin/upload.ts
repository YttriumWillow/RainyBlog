/**
 * 上传图片：存成 uploads/<时间戳>-<6 位随机>.<扩展名>，返回 /uploads/<文件名>。
 */
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { MAX_IMAGE_BYTES } from '../../../lib/images';
import { UPLOAD_TYPES, uploadsDir } from '../../../lib/uploads';

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return Response.json({ error: '没有收到文件' }, { status: 400 });
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!UPLOAD_TYPES[ext]) {
    return Response.json({ error: '只支持 jpg / png / gif / webp / avif 图片' }, { status: 415 });
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return Response.json({ error: '图片不能超过 8 MB' }, { status: 413 });
  }

  // 根据实际解码结果核对后缀。保留上传原件，画廊列表与书封只加载缩小的首帧。
  const data = Buffer.from(await file.arrayBuffer());
  let preview;
  try {
    const image = sharp(data, { limitInputPixels: 64_000_000 });
    const { format, compression } = await image.metadata();
    const type = format === 'heif' && compression === 'av1' ? 'avif' : format;
    if ('image/' + type !== UPLOAD_TYPES[ext]) {
      return Response.json({ error: '图片内容和扩展名不一致' }, { status: 415 });
    }
    preview = await image.autoOrient()
      .resize({ width: 1120, height: 1280, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    return Response.json({ error: '无法解码图片，请检查文件是否完整且不超过 6400 万像素' }, { status: 415 });
  }

  const dir = uploadsDir();
  await mkdir(path.join(dir, 'previews'), { recursive: true });
  // 时间戳 + 随机串：文件名不会撞车，图片也不会被后来的同名文件顶掉
  const name = Date.now() + '-' + randomBytes(3).toString('hex') + ext;
  const filePath = path.join(dir, name);
  await writeFile(filePath, data, { flag: 'wx' });
  await writeFile(path.join(dir, 'previews', name + '.webp'), preview.data, { flag: 'wx' });

  return Response.json({ url: '/uploads/' + name, width: preview.info.width, height: preview.info.height });
};
