import { describe, expect, it, vi } from 'vitest';
import { pagePhotos, photoDigest } from '../src/lib/photo-picker-server';
import { requestPhotoPage } from '../src/lib/photo-picker-client';

const photos = Array.from({ length: 123 }, (_, i) => ({
  src: '/uploads/' + i + '-abcdef.jpg',
  label: i % 2 ? '山间雨后 ' + i : '庭院 ' + i,
  category: i % 2 ? '山水' : '建筑',
}));

describe('后台选图分页', () => {
  it('限制返回数量并保持分页顺序', () => {
    const first = pagePhotos(photos, { source: 'uploads', limit: 24 });
    const second = pagePhotos(photos, { source: 'uploads', offset: first.nextOffset!, limit: 24 });
    expect(first.items).toHaveLength(24);
    expect(second.items[0]).toEqual(photos[24]);
    expect(first.total).toBe(123);
    expect(second.revision).toBe(first.revision);
    expect(pagePhotos(photos, { source: 'uploads', limit: 500 }).items).toHaveLength(48);
  });
  it('结合搜索、分类、已加入排除和收藏顺序', () => {
    const page = pagePhotos(photos, {
      source: 'gallery', q: '雨后 山水', category: '山水', view: 'recent',
      ids: [photoDigest(photos[5].src), photoDigest(photos[1].src), 'memory:' + photos[3].src],
      exclude: [photos[1].src], limit: 1,
    });
    expect(page.items).toEqual([photos[5]]);
    expect(page.total).toBe(2);
    expect(page.nextOffset).toBe(1);
    expect(page.categories).toEqual(['山水', '建筑'].sort());
  });
  it('内容变更时分页版本变化', () => {
    const query = { source: 'uploads' as const };
    expect(pagePhotos(photos, query).revision).not.toBe(pagePhotos(photos.slice(1), query).revision);
  });
  it('普通查询用 GET，长列表筛选用同源 POST 并传递取消信号', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ items: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const controller = new AbortController();
      await requestPhotoPage({ source: 'uploads', q: '山水' }, controller.signal);
      expect(fetchMock.mock.calls[0][0]).toContain('/api/admin/photo-picker/?');
      await requestPhotoPage({ source: 'uploads', view: 'favorites', ids: [photoDigest('a')] }, controller.signal);
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', signal: controller.signal, credentials: 'same-origin' });
      await requestPhotoPage({ source: 'uploads', exclude: [photos[0].src] });
      expect(fetchMock.mock.calls[2][1].method).toBe('POST');
    } finally { vi.unstubAllGlobals(); }
  });
});
