/** 正视读者不需要下载 Three.js。浏览器的隐私设置可能会阻止读取偏好。 */
export function prefersDepth() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try { return localStorage.getItem('shelf-view') !== '2d'; } catch { return true; }
}

// 入口和预热共用同一个动态导入，构建时会并行预加载渲染器的依赖。
export const loadScene = () => import('./scene3d');

/** 低功耗时优先保留一倍像素，较大的屏幕再按约 130 万像素控制绘制成本。 */
export function scenePixelRatio(width: number, height: number, scale: number, lowPower: boolean): number {
  const native = Math.min(2, scale || 1);
  if (!lowPower) return native;
  return Math.min(native, 1, Math.max(.5, Math.sqrt(1_300_000 / Math.max(1, width * height))));
}

/** 只保留刚离开的一个场景。模型是服务器实际返回的书架数据，不能只比较书的数量。 */
export function sceneCache<T extends {
  suspend(): void;
  available(): boolean;
  dispose(release: boolean): void;
}>(lifetime = 90_000) {
  let parked: { model: string; scene: T; timer: ReturnType<typeof setTimeout> } | undefined;
  function clear() {
    if (!parked) return;
    const { scene, timer } = parked;
    parked = undefined;
    clearTimeout(timer);
    scene.dispose(true);
  }
  return {
    clear,
    put(model: string, scene: T) {
      clear();
      scene.suspend();
      parked = { model, scene, timer: setTimeout(clear, lifetime) };
    },
    take(model: string) {
      if (!parked) return;
      if (model !== parked.model || !parked.scene.available()) {
        clear();
        return;
      }
      const { scene, timer } = parked;
      parked = undefined;
      clearTimeout(timer);
      return scene;
    },
  };
}
