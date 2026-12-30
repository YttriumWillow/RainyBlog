import type { PhotoPage, PhotoQuery } from './photo-picker-types';

/** 仅筛选当前页所需元数据。长列表通过同源只读请求传递。 */
export async function requestPhotoPage(query: PhotoQuery, signal?: AbortSignal): Promise<PhotoPage> {
  const usePost = (query.view && query.view !== 'all') || !!query.exclude?.length;
  const params = new URLSearchParams({
    source: query.source,
    q: query.q || '',
    category: query.category || '',
    offset: String(query.offset ?? 0),
    limit: String(query.limit ?? 24),
  });
  const response = await fetch('/api/admin/photo-picker/' + (usePost ? '' : '?' + params), {
    method: usePost ? 'POST' : 'GET',
    headers: usePost ? { 'Content-Type': 'application/json' } : undefined,
    body: usePost ? JSON.stringify(query) : undefined,
    signal, cache: 'no-store', credentials: 'same-origin',
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('登录已过期，请重新登录。');
  if (!response.ok || !data || data.error) throw new Error(data?.error || '无法读取图片列表，请稍后重试。');
  return data as PhotoPage;
}
