import { describe, expect, it } from 'vitest';
import { moveGalleryItem } from '../src/lib/gallery-order';

describe('gallery order', () => {
  it('moves toward either end without changing other entries', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(moveGalleryItem(items, 0, 2)).toBe(true);
    expect(items).toEqual(['b', 'c', 'a', 'd']);
    expect(moveGalleryItem(items, 3, 0)).toBe(true);
    expect(items).toEqual(['d', 'b', 'c', 'a']);
  });

  it('leaves the order untouched for invalid or identical positions', () => {
    const items = ['a', 'b'];
    for (const [from, to] of [[-1, 0], [0, 2], [1, 1], [0.5, 1], [NaN, 0]]) {
      expect(moveGalleryItem(items, from, to)).toBe(false);
      expect(items).toEqual(['a', 'b']);
    }
  });
});
