/* eslint-env jest */
import { FIT_VIEW, MAX_ZOOM, MIN_ZOOM, fitScale, gestureView, projection } from '../lib/view';

describe('view', () => {
  const size = { width: 400, height: 300 };
  const bbox = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 50, z: 0 } };

  it('fits the box with padding and centers it, Y up', () => {
    const scale = fitScale(bbox, size);
    expect(scale).toBeCloseTo(3.52);
    const p = projection(bbox, size, FIT_VIEW);
    expect(p.x(50)).toBeCloseTo(200);
    expect(p.y(25)).toBeCloseTo(150);
    expect(p.y(50)).toBeLessThan(p.y(0));
  });

  it('keeps the world point under the pinch center fixed', () => {
    const start = { zoom: 1, panX: 10, panY: -5 };
    const mid = { x: 300, y: 120 };
    const next = gestureView(start, mid, 100, mid, 200, size);
    expect(next.zoom).toBe(2);
    const before = projection(bbox, size, start);
    const after = projection(bbox, size, next);
    // world point under `mid` before: invert x
    const worldX = (mid.x - size.width / 2 - start.panX) / before.scale + 50;
    expect(after.x(worldX)).toBeCloseTo(mid.x);
  });

  it('pans with equal finger distances and clamps zoom', () => {
    const start = { zoom: 1, panX: 0, panY: 0 };
    const moved = gestureView(start, { x: 10, y: 10 }, 1, { x: 40, y: 25 }, 1, size);
    expect(moved).toEqual({ zoom: 1, panX: 30, panY: 15 });
    expect(gestureView(start, { x: 0, y: 0 }, 1, { x: 0, y: 0 }, 1e6, size).zoom).toBe(MAX_ZOOM);
    expect(gestureView(start, { x: 0, y: 0 }, 1e6, { x: 0, y: 0 }, 1, size).zoom).toBe(MIN_ZOOM);
  });
});
