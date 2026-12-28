import type { GalleryItem } from './gallery';
import { MAX_IMAGE_BYTES, previewSrc } from './images';

export type GallerySnapshot = { items: GalleryItem[]; revision: string; problem?: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/admin/' + path, init);
  if (response.status === 401) throw new Error('登录已过期，请重新登录。');
  const data = await response.json().catch(() => null);
  if (!data || !response.ok || data.problem) {
    throw new Error(data?.error || data?.problem || '暂时无法完成操作，请稍后重试。');
  }
  return data;
}

export const galleryPhotos = () => api<GallerySnapshot>('gallery/');
export const allUploads = async () => (await api<{ uploads: string[] }>('gallery/?uploads=1')).uploads;
export const updateGallery = (data: GallerySnapshot) => api<GallerySnapshot>('gallery/', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

export async function uploadPhoto(file: File) {
  if (!file.size) throw new Error('文件为空');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片不能超过 8 MB');
  const form = new FormData();
  form.append('file', file);
  const { url, width, height } = await api<{ url: string; width: number; height: number }>(
    'upload/', { method: 'POST', body: form },
  );
  return { src: url, ratio: width / height };
}

/** 两个选图器共享缩略图。未下载的原件不进入 DOM。 */
export function photoTile(src: string, label: string, action: (tile: HTMLButtonElement) => void) {
  const tile = document.createElement('button');
  tile.className = 'photo-tile';
  tile.type = 'button';
  tile.title = label;
  tile.setAttribute('aria-label', label);
  const image = document.createElement('img');
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.src = previewSrc(src);
  image.onerror = () => { tile.disabled = true; image.alt = '无法加载'; };
  tile.append(image);
  tile.onclick = () => action(tile);
  return tile;
}
