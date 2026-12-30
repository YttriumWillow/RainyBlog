import { createHash } from 'node:crypto';
import { readGallery, uploadedImages } from './gallery';
import type { PhotoChoice, PhotoPage, PhotoQuery } from './photo-picker-types';

export const photoDigest = (src: string) => createHash('sha256').update(src).digest('hex');

/** 只读取索引和文件名，不读取图片内容，也不持有内容写锁。 */
export function pagePhotos(photos: PhotoChoice[], query: PhotoQuery): PhotoPage {
  const categories = [...new Set(photos.flatMap(photo => photo.category ? [photo.category] : []))].sort();
  const words = (query.q || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const excluded = new Set(query.exclude || []);
  let matches = photos.filter(photo => !excluded.has(photo.src) &&
    (!query.category || photo.category === query.category) &&
    words.every(word => [photo.label, photo.src, photo.category || ''].join(' ').toLocaleLowerCase().includes(word)));
  if (query.view && query.view !== 'all') {
    const order = new Map((query.ids || []).map((id, index) => [id, index]));
    matches = matches.flatMap(photo => {
      const rank = order.get(photoDigest(photo.src)) ?? order.get('memory:' + photo.src);
      return rank === undefined ? [] : [{ photo, rank }];
    }).sort((a, b) => a.rank - b.rank).map(item => item.photo);
  }
  const offset = Math.max(0, Math.floor(query.offset || 0));
  const limit = Math.min(48, Math.max(1, Math.floor(query.limit || 24)));
  const items = matches.slice(offset, offset + limit);
  return {
    items, categories, total: matches.length,
    nextOffset: offset + items.length < matches.length ? offset + items.length : null,
    revision: photoDigest(JSON.stringify(photos)),
  };
}

export async function searchPhotoPicker(query: PhotoQuery) {
  let photos: PhotoChoice[];
  if (query.source === 'gallery') {
    const gallery = await readGallery();
    if (gallery.problem) throw new Error(gallery.problem);
    photos = gallery.items.map(({ src, title, featured, category }, i) => ({
      src, label: (title || '作品 ' + (i + 1)) + (featured ? '' : '（未精选）'), category: category || '未分类',
    }));
  } else {
    photos = (await uploadedImages()).map((src, i) => ({ src, label: '图片 ' + (i + 1) + ' · ' + src.split('/').pop() }));
  }
  return pagePhotos(photos, query);
}
