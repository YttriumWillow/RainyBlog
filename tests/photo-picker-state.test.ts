import { describe, expect, it } from 'vitest';
import { adminThumbnail, filterPhotos, PHOTO_BATCH, readPreference } from '../src/lib/photo-browser';

describe('作者选图', () => {
  it('恢复合法偏好并忽略损坏或未知的存储值', () => {
    expect(readPreference('broken')).toEqual({ source: 'gallery', view: 'all', category: '' });
    expect(readPreference('{"source":"uploads","view":"favorites","category":"山水"}'))
      .toEqual({ source: 'uploads', view: 'favorites', category: '山水' });
    expect(readPreference('{"source":"other","view":"other","category":42}'))
      .toEqual({ source: 'gallery', view: 'all', category: '' });
  });
  it('组合分类和多个关键词，支持标题、分类和文件名', () => {
    const photos = [
      { src: '/uploads/123-abcdef.jpg', label: '山间 雨后', category: '山水' },
      { src: '/gallery/cma-1.jpg', label: '庭院', category: '建筑' },
    ];
    expect(filterPhotos(photos, '雨后 ABCDEF', '山水')).toEqual([photos[0]]);
    expect(filterPhotos(photos, '山水', '建筑')).toEqual([]);
    expect(filterPhotos(photos, '')).toEqual(photos);
  });
  it('缩略图请求仅指向站内鉴权接口并编码地址', () => {
    expect(adminThumbnail('/uploads/a.jpg', true)).toBe('/api/admin/media/?thumb=%2Fuploads%2Fa.jpg&trashed=1');
    expect(PHOTO_BATCH).toBeGreaterThan(0);
    expect(PHOTO_BATCH).toBeLessThanOrEqual(48);
  });
});
