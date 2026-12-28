import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { z } from 'astro/zod';
import { atomicWrite } from './content/files';
import { galleryPath, uploadsDir } from './content/paths';
import { isUpload, UPLOAD_NAME_RE } from './images';
import { readConfigSnapshot, readConfigValue, saveConfigSnapshot } from './config-history';
import credits from './gallery-credits.json';

/** 内置作品也能从列表移除。授权来源独立于管理员可编辑的标题和说明。 */
const originals = new Map(Object.entries(credits));
export const museumSource = (src: string) => originals.get(src);

const item = z.object({
  src: z.string().refine(src => isUpload(src) || originals.has(src), '请选择已上传的图片或内置作品'),
  title: z.string().trim().max(100),
  caption: z.string().trim().max(500),
  category: z.string().trim().max(30).optional(),
  featured: z.boolean(),
  ratio: z.number().positive().optional(),
});
export type GalleryItem = z.infer<typeof item>;
const gallery = z.object({
  items: z.array(item).refine(
    items => new Set(items.map(i => i.src)).size === items.length, '同一张图片只能加入画廊一次',
  ),
});
export const galleryUpdate = gallery.extend({ revision: z.string().min(1) });

function snapshot(items: GalleryItem[]) {
  const revision = createHash('sha256').update(JSON.stringify(items)).digest('hex');
  return { revision, items };
}

export async function readGallery(): Promise<ReturnType<typeof snapshot> & { problem?: string }> {
  try {
    const raw = await readFile(galleryPath(), 'utf8');
    return snapshot(gallery.parse(JSON.parse(raw)).items);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return snapshot([]);
    return { ...snapshot([]), problem: '无法读取 gallery.json，请检查文件格式和读取权限。已暂停保存以保护原配置。' };
  }
}

export async function featuredImages() {
  const { items } = await readGallery();
  return items.filter(item => item.featured);
}

/** 仅在登录后的选图器中列出原件，便于复用文章插图和之前单独上传的封面。 */
export async function uploadedImages() {
  try {
    const files = await readdir(uploadsDir(), { withFileTypes: true });
    return files.filter(file => file.isFile() && UPLOAD_NAME_RE.test(file.name))
      .map(file => '/uploads/' + file.name).sort().reverse();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

// 同一个 Node 服务中串行核对版本及写文件，避免两个标签页的保存互相覆盖。
let writing = Promise.resolve();
export function saveGallery(update: z.infer<typeof galleryUpdate>, restoreId?: string) {
  const pending = writing.then(async () => {
    const current = await readGallery();
    if (current.problem) return { error: current.problem, status: 409 };
    if (current.revision !== update.revision) {
      return { error: '画廊已在别处更新，请刷新后重新选择。已上传的图片仍可从「已上传」中找到。', status: 409 };
    }
    if (restoreId) {
      const historical = await readConfigSnapshot('gallery', restoreId);
      const parsed = gallery.safeParse(historical.value);
      if (!parsed.success) return { error: '历史画廊配置格式不合法。', status: 400 };
      update = { ...parsed.data, revision: update.revision };
    }
    const previous = new Set(current.items.map(i => i.src));
    const files = new Set(await uploadedImages());
    if (update.items.some(i => !previous.has(i.src) && !files.has(i.src) && !originals.has(i.src))) {
      return { error: '有图片尚未上传或已不存在，请重新选择。', status: 400 };
    }
    const previousValue = await readConfigValue(galleryPath(), { items: current.items });
    await saveConfigSnapshot('gallery', previousValue, restoreId ? 'restore' : 'save');
    await atomicWrite(galleryPath(), JSON.stringify({ items: update.items }, null, 2) + '\n');
    return snapshot(update.items);
  });
  writing = pending.then(() => {}, () => {});
  return pending;
}
