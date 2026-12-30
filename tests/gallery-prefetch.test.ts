import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowGalleryPrefetch, createGalleryPrefetch, galleryNeighbours } from '../src/lib/gallery-prefetch';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('gallery prefetch', () => {
  it('uses only distinct neighbours in the current order, including at the ends', () => {
    expect(galleryNeighbours(['a'], 0)).toEqual([]);
    expect(galleryNeighbours(['a', 'b'], 0)).toEqual(['b']);
    expect(galleryNeighbours(['a', 'b', 'c'], 0)).toEqual(['b', 'c']);
    expect(galleryNeighbours(['a', 'b', 'c', 'd'], 2)).toEqual(['d', 'b']);
    expect(galleryNeighbours(['a'], -1)).toEqual([]);
  });

  it('honours reduced data and slow connections', () => {
    expect(allowGalleryPrefetch()).toBe(true);
    expect(allowGalleryPrefetch(undefined, true)).toBe(false);
    expect(allowGalleryPrefetch({ saveData: true })).toBe(false);
    expect(allowGalleryPrefetch({ effectiveType: '3g' })).toBe(false);
    expect(allowGalleryPrefetch({ downlink: 1 })).toBe(false);
    expect(allowGalleryPrefetch({ rtt: 600 })).toBe(false);
    expect(allowGalleryPrefetch({ effectiveType: '4g', downlink: 10 })).toBe(true);
  });

  function setup(saveData = false) {
    vi.useFakeTimers();
    vi.stubGlobal('document', { hidden: false });
    vi.stubGlobal('navigator', { onLine: true, connection: { saveData } });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true, headers: { get: () => null }, blob: async () => new Blob(['image']),
    }));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cached');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return { fetch, revoke, prefetch: createGalleryPrefetch(['a', 'b', 'c', 'd']) };
  }

  it('waits for the foreground image and a settled selection, then reuses and releases neighbours', async () => {
    const { fetch, revoke, prefetch } = setup();
    expect(prefetch.select(0)).toBe('a');
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).not.toHaveBeenCalled();
    prefetch.loaded(0);
    prefetch.select(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).not.toHaveBeenCalled();
    prefetch.loaded(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['c', 'a']);
    expect(prefetch.select(2)).toBe('blob:cached');
    prefetch.clear();
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('does not fetch on a data-saving connection', async () => {
    const { fetch, prefetch } = setup(true);
    prefetch.select(0);
    prefetch.loaded(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).not.toHaveBeenCalled();
    prefetch.clear();
  });

  it('aborts pending work when switching or closing', async () => {
    const { fetch, prefetch } = setup();
    fetch.mockImplementation(() => new Promise<never>(() => {}));
    prefetch.select(0);
    prefetch.loaded(0);
    await vi.advanceTimersByTimeAsync(250);
    const signal = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].signal!;
    expect(signal.aborted).toBe(false);
    prefetch.select(1);
    expect(signal.aborted).toBe(true);
    prefetch.clear();
  });
});
