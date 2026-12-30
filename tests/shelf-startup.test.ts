import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSpineFont } from '../src/lib/archive-wall/lettering';
import { prefersDepth, sceneCache } from '../src/lib/archive-wall/startup';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('书架首屏', () => {
  it.each([
    [false, null, true],
    [false, '2d', false],
    [false, '3d', true],
    [true, '3d', false],
    [true, null, false],
  ])('减少动效 %s，保存的视图 %s，直接加载立体 %s', (reduced, stored, depth) => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    vi.stubGlobal('localStorage', { getItem: () => stored });
    expect(prefersDepth()).toBe(depth);
  });

  it('禁用浏览器存储时仍可按系统偏好打开书架', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); } });
    expect(prefersDepth()).toBe(true);
  });

  it('已缓存的字体不重复加载，未命中时只请求给定标题，失败后保留本机字形', async () => {
    const load = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'));
    const check = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    vi.stubGlobal('document', { fonts: { check, load } });
    expect(loadSpineFont(['山'])).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    await expect(loadSpineFont(['山', '雨'])).resolves.toBe(true);
    expect(load).toHaveBeenCalledWith('600 18px "Rainy Han Serif"', '山雨');
    await expect(loadSpineFont(['风'])).resolves.toBe(false);
  });
});

describe('离架后保留的立体场景', () => {
  const scene = () => ({ suspend: vi.fn(), available: vi.fn(() => true), dispose: vi.fn() });
  const model = JSON.stringify({ title: '日记', cover: 'spring.jpg' });

  it('同一模型只能取回一次，取回后旧计时器不再释放正在显示的画布', () => {
    vi.useFakeTimers();
    const cache = sceneCache(), shelf = scene();
    cache.put(model, shelf);
    expect(shelf.suspend).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(89_999);
    expect(cache.take(model)).toBe(shelf);
    expect(cache.take(model)).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(shelf.dispose).not.toHaveBeenCalled();
  });

  it('换封面或 WebGL 上下文丢失时舍弃旧场景', () => {
    vi.useFakeTimers();
    const cache = sceneCache(), a = scene(), b = scene();
    cache.put(model, a);
    expect(cache.take(model.replace('spring', 'winter'))).toBeUndefined();
    expect(a.dispose).toHaveBeenCalledWith(true);
    cache.put(model, b);
    b.available.mockReturnValue(false);
    expect(cache.take(model)).toBeUndefined();
    expect(b.dispose).toHaveBeenCalledWith(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('只保留最近一个场景，超时或离开文档后释放一次', () => {
    vi.useFakeTimers();
    const cache = sceneCache(), a = scene(), b = scene(), c = scene();
    cache.put(model, a);
    cache.put(model, b);
    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(90_000);
    expect(cache.take(model)).toBeUndefined();
    expect(b.dispose).toHaveBeenCalledTimes(1);
    cache.put(model, c);
    cache.clear();
    cache.clear();
    expect(c.dispose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
