import { describe, expect, it } from 'vitest';
import { photoLink, swipeDirection } from '../src/scripts/photo-browser';

describe('图片浏览', () => {
  it('分享链接保留分类并定位作品', () => {
    expect(photoLink('https://example.org/gallery/?category=%E5%B1%B1#old', 'photo-cma-103244.jpg'))
      .toBe('https://example.org/gallery/?category=%E5%B1%B1#photo-cma-103244.jpg');
    expect(photoLink('https://example.org/gallery/', 'photo-123-abcdef.png'))
      .toBe('https://example.org/gallery/#photo-123-abcdef.png');
  });
  it('仅将明显的单指横向移动识别为换图', () => {
    expect(swipeDirection(-80, 12)).toBe(1);
    expect(swipeDirection(80, 12)).toBe(-1);
    expect(swipeDirection(55, 0)).toBe(0);
    expect(swipeDirection(80, 50)).toBe(0);
    expect(swipeDirection(0, 100)).toBe(0);
  });
});
