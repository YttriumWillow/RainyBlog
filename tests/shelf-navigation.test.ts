import { describe, expect, it } from 'vitest';
import { OrthographicCamera, Quaternion, Vector3 } from 'three';
import { layoutShelfBays } from '../src/lib/archive-wall/path';
import { adjacentBay, bayUnderCamera, betweenCameras, cameraOnPath, dragStep, flatWindow, travelDuration } from '../src/lib/archive-wall/navigation';
import { jacketOpacity, placeCamera } from '../src/lib/archive-wall/scene3d';

const { bays } = layoutShelfBays(
  [640, 705, 681, 648, 850, 620].map((width, i) => ({ width, bayKey: String(i) })),
);

describe('按空间位置换格', () => {
  it('大跨度移动中拖动从镜头所在层接手，识别反向行、错缝和单独的末格', () => {
    for (const { index } of bays) expect(bayUnderCamera(bays, cameraOnPath(bays, index))).toBe(index);
    const middle = betweenCameras(cameraOnPath(bays, 0), cameraOnPath(bays, 5), .5);
    expect(bayUnderCamera(bays, { ...middle, cx: bays[2].x - 1 })).toBe(3);
    expect(bayUnderCamera(bays, { ...middle, cx: bays[2].x + 1 })).toBe(2);
    expect(bayUnderCamera(bays.slice(0, 5), cameraOnPath(bays, 5))).toBe(4);
  });
  it('长书架按正视窗口和缩放预留上下各一层，跨层途中仍有连续层板', () => {
    expect(flatWindow(170, 680, 1)).toEqual({ first: -2, last: 2 });
    expect(flatWindow(170 + 340 * 50, 680, 1)).toEqual({ first: 48, last: 52 });
    for (const scale of [.3, .8, 1, 1.6]) {
      for (let y = 100; y < 35_000; y += 123.25) {
        const { first, last } = flatWindow(y, 820, scale);
        expect((first + 1) * 340).toBeLessThanOrEqual(y - 410 / scale);
        expect(last * 340).toBeGreaterThan(y + 410 / scale);
      }
    }
  });
  it('每一层都按实际左右移动，在四个外边缘停止', () => {
    // 从左到右、从上到下的序号分别是 0 1 / 3 2 / 4 5。
    const steps = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
    expect(bays.map(b => steps.map(d => adjacentBay(bays, b.index, d)))).toEqual([
      [0, 1, 0, 3], [0, 1, 1, 2], [3, 2, 1, 5],
      [3, 2, 0, 4], [4, 5, 3, 4], [4, 5, 2, 5],
    ]);
  });

  it('末层只剩一格时两边都能抵达，单格书架不会越界', () => {
    for (const count of [3, 5]) {
      const partial = bays.slice(0, count);
      expect(adjacentBay(partial, count - 2, 'ArrowDown')).toBe(count - 1);
      expect(adjacentBay(partial, count - 3, 'ArrowDown')).toBe(count - 1);
      expect(adjacentBay(partial, count - 1, 'ArrowDown')).toBe(count - 1);
    }
    expect(adjacentBay(bays.slice(0, 1), 0, 'ArrowRight')).toBe(0);
  });

  it('定向换格沿两中心之间的直线，只有滚轮经过中间格', () => {
    const from = cameraOnPath(bays, 0), to = cameraOnPath(bays, 5);
    for (let i = 0; i <= 20; i++) {
      const t = i / 20, p = betweenCameras(from, to, t);
      expect((p.cx - from.cx) * (to.cy - from.cy)).toBeCloseTo((p.cy - from.cy) * (to.cx - from.cx));
      expect(p.span).toBeCloseTo(from.span * (1 - t) + to.span * t);
      expect(p.zoom).toBe(1);
    }
    expect(betweenCameras(from, to, .2)).not.toEqual(cameraOnPath(bays, 1));
    expect(cameraOnPath(bays, 1).cx).toBe(bays[1].cx);
    expect(travelDuration(from, from)).toBe(0);
    expect(travelDuration(from, to)).toBeGreaterThan(260);
    expect(travelDuration(from, { ...to, cy: 1e6 })).toBeLessThanOrEqual(560);
  });

  it('抖动不换格，横竖拖动与快速轻扫按主方向移动一格', () => {
    expect(dragStep(4, 11, 300, 8).commit).toBe(false);
    expect(dragStep(36, 3, 520, 610).commit).toBe(false);
    expect(dragStep(-33, 4, 520, 70)).toMatchObject({ direction: 'ArrowLeft', commit: true });
    expect(dragStep(400, 4, 260, 780)).toEqual({ direction: 'ArrowRight', commit: true, fraction: 1 });
    expect(dragStep(4, -90, 300, 650)).toMatchObject({ direction: 'ArrowUp', commit: true });
    expect(dragStep(-11, 115, 300, 650)).toMatchObject({ direction: 'ArrowDown', commit: true });
  });
});

describe('封面图的可见性', () => {
  it.each([[1440, 900], [390, 844]])('在 %i × %i 下，平放书本背面和侧缘没有穿透的图片', (w, h) => {
    const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 8000);
    placeCamera(camera, w, h, 640, 0, 0, 1);
    const flat = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    const front = camera.quaternion.clone().multiply(
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2),
    );
    expect(jacketOpacity(1, flat, camera.quaternion)).toBe(0);
    expect(jacketOpacity(1, camera.quaternion, camera.quaternion)).toBe(0);
    expect(jacketOpacity(.82, front, camera.quaternion)).toBe(0);
    expect(jacketOpacity(1, front, camera.quaternion)).toBe(1);
    let previous = 0;
    for (let i = 0; i <= 100; i++) {
      const amount = jacketOpacity(1, flat.clone().slerp(front, i / 100), camera.quaternion);
      expect(amount).toBeGreaterThanOrEqual(previous);
      previous = amount;
    }
  });
});
