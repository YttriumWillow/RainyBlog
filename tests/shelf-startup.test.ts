import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group } from 'three';
import { Drawing, SceneArt } from '../src/lib/archive-wall/geometry';
import { loadSpineFont } from '../src/lib/archive-wall/lettering';
import { prefersDepth, sceneCache, scenePixelRatio } from '../src/lib/archive-wall/startup';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('书架首屏', () => {
  it('同一场景复用两张阴影，移除单本书不影响其余书的透明度和贴图', () => {
    const gradient = () => ({ addColorStop: vi.fn() });
    const ctx = { scale: vi.fn(), createRadialGradient: gradient, createLinearGradient: gradient, setTransform: vi.fn(), fillRect: vi.fn() };
    const createElement = vi.fn(() => ({ getContext: () => ctx }));
    vi.stubGlobal('document', { createElement });
    const pool = new SceneArt();
    const first = pool.take(), second = pool.take();
    const a = first.wash(120, 80, [0, 0, 0], true).material;
    const b = second.wash(90, 50, [1, 2, 3], true).material;
    const wall = second.wash(90, 50, [1, 2, 3]).material;
    expect(createElement).toHaveBeenCalledTimes(2);
    expect(a.map).toBe(b.map);
    expect(b.map).not.toBe(wall.map);
    a.opacity = 0;
    expect(b.opacity).toBeGreaterThan(0);
    const release = vi.spyOn(a.map!, 'dispose');
    pool.release(first);
    pool.release(second);
    expect(release).not.toHaveBeenCalled();
    pool.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('摆件只在当前场景回收，每种至多保留两个，释放场景时一并销毁', () => {
    const group = new Group(), pool = new SceneArt();
    const items = Array.from({ length: 3 }, () => pool.take('speaker'));
    const frees = items.map(art => vi.spyOn(art, 'dispose'));
    for (const item of items) {
      group.add(item.group);
      pool.release(item, 'speaker');
    }
    expect(group.children).toHaveLength(0);
    expect(frees.map(fn => fn.mock.calls.length)).toEqual([0, 0, 1]);
    const reused = pool.take('speaker');
    expect(reused).toBe(items[1]);
    pool.release(reused, 'speaker');
    pool.dispose();
    expect(frees.map(fn => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('途经层在镜头停下时恢复高清书脊，字体就绪再次更新时无需释放同尺寸贴图', () => {
    const ctx = {
      scale: vi.fn(), translate: vi.fn(), rotate: vi.fn(), save: vi.fn(), restore: vi.fn(),
      fillText: vi.fn(), measureText: () => ({ width: 16 }),
    };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    const art = new Drawing(new Group());
    art.volume(40, 180, { title: '雨', id: 'rain', tone: 'xuan', band: false }, true, true);
    const map = art.labels[0].map!;
    const dispose = vi.spyOn(map, 'dispose');
    expect(map.image).toMatchObject({ width: 40, height: 180 });
    art.reprint!();
    expect(map.image).toMatchObject({ width: 160, height: 720 });
    art.reprint!();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
    art.dispose();
  });
  it('默认限制在两倍像素，低功耗模式在高分屏和大窗口降低绘制面积', () => {
    expect(scenePixelRatio(390, 810, 3, false)).toBe(2);
    expect(scenePixelRatio(390, 810, 3, true)).toBe(1);
    expect(scenePixelRatio(1366, 768, 1, true)).toBe(1);
    expect(scenePixelRatio(1280, 720, .8, true)).toBe(.8);
    expect(scenePixelRatio(1920, 1080, 2, true)).toBeCloseTo(.792, 2);
    expect(scenePixelRatio(0, 0, 1, true)).toBe(1);
  });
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
