/**
 * 上传图片：存成 uploads/<时间戳>-<6 位随机>.<扩展名>，返回 /uploads/<文件名>。
 */
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { withContentLock } from '../../../../scripts/content-lock.mjs';
import { contentRoot, siteConfigPath } from '../../../lib/content/paths';
import { originalName, previewImage, processImage, readNames } from '../../../lib/admin/media';
import { atomicWrite } from '../../../lib/content/files';
import path from 'node:path';
import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { assertSameOrigin, requireAdminApi } from '../../../lib/auth/guard';
import { MAX_IMAGE_BYTES } from '../../../lib/images';
import { UPLOAD_TYPES, UPLOAD_NAME_RE, uploadsDir } from '../../../lib/uploads';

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
  let data:Buffer = Buffer.from(await file.arrayBuffer());
  let preview;
  try {
    const image = sharp(data, { limitInputPixels: 64_000_000 });
    const { format, compression } = await image.metadata();
    const type = format === 'heif' && compression === 'av1' ? 'avif' : format;
    if ('image/' + type !== UPLOAD_TYPES[ext]) {
      return Response.json({ error: '图片内容和扩展名不一致' }, { status: 415 });
    }
    if (form?.get('strip') === '1' && type) {
      data = await processImage(data,type as 'jpeg'|'webp'|'avif'|'png'|'gif',94,true);
    }
    preview = await previewImage(data);
  } catch {
    return Response.json({ error: '无法解码图片，请检查文件是否完整且不超过 6400 万像素' }, { status: 415 });
  }

  const {width,height}=preview.info;
  const thumbnail=preview.data;
  return withContentLock(contentRoot(),async()=>{
    const dir = uploadsDir();
    const catalog=path.join(path.dirname(siteConfigPath()),'media.json');
    await mkdir(path.join(dir, 'previews'), {recursive:true});
    const entries=await readdir(dir,{withFileTypes:true});
    for(const entry of entries) {
      if(!entry.isFile() || !UPLOAD_NAME_RE.test(entry.name)) continue;
      const target=path.join(dir,entry.name);
      if((await stat(target)).size===data.length && data.equals(await readFile(target))) {
        return Response.json({url:'/uploads/'+entry.name,width,height,duplicate:true});
      }
    }
    const names=readNames(await readFile(catalog).catch(error=>{
      if(error.code==='ENOENT') return undefined;
      throw error;
    }));
    const name = Date.now() + '-' + randomBytes(3).toString('hex') + ext;
    const filePath = path.join(dir, name);
    const previewPath=path.join(dir, 'previews', name + '.webp');
    await writeFile(filePath, data, { flag:'wx',mode:0o600 });
    try {
      await writeFile(previewPath, thumbnail, { flag:'wx',mode:0o600 });
      try {
        names[name]=originalName(file.name) || name;
        await atomicWrite(catalog,JSON.stringify(names,null,2)+'\n');
      } catch(error) {await unlink(previewPath);throw error;}
    } catch(error) {await unlink(filePath);throw error;}
    return Response.json({url:'/uploads/'+name,width,height,duplicate:false});
  }).catch(()=>Response.json({error:'上传未完成，请检查媒体索引或目录权限。'},{status:409}));
};
