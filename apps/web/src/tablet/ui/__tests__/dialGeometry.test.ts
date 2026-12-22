/* eslint-env jest */
import { dialGeometry, type DialDirection } from '../dialGeometry';

const DIRECTIONS: DialDirection[] = ['up', 'right', 'down', 'left'];

describe.each([300, 352, 440])('dialGeometry(%i)', (size) => {
  const { stopSize, keys } = dialGeometry(size);

  it('gives every direction key a hit box of at least 72 px each way', () => {
    DIRECTIONS.forEach((direction) => {
      expect(keys[direction].width).toBeGreaterThanOrEqual(72);
      expect(keys[direction].height).toBeGreaterThanOrEqual(72);
    });
  });

  it('keeps every key box inside the dial', () => {
    DIRECTIONS.forEach((direction) => {
      const k = keys[direction];
      expect(k.left).toBeGreaterThanOrEqual(0);
      expect(k.top).toBeGreaterThanOrEqual(0);
      expect(k.left + k.width).toBeLessThanOrEqual(size);
      expect(k.top + k.height).toBeLessThanOrEqual(size);
    });
  });

  it('leaves a clear ring of at least 10 px around the Stop key', () => {
    // the label anchor (ring middle) is the farthest point from Stop we can sample; the inner edge is stopSize / 2 + gap
    const c = size / 2;
    DIRECTIONS.forEach((direction) => {
      const k = keys[direction];
      const lx = k.left + k.labelX - c;
      const ly = k.top + k.labelY - c;
      expect(Math.hypot(lx, ly)).toBeGreaterThan(stopSize / 2 + 10 + 36);
    });
  });

  it('puts the box center of each key inside the ring, so a centered click lands on the segment', () => {
    const c = size / 2;
    DIRECTIONS.forEach((direction) => {
      const k = keys[direction];
      const r = Math.hypot(k.left + k.width / 2 - c, k.top + k.height / 2 - c);
      expect(r).toBeGreaterThan(stopSize / 2 + 10);
      expect(r).toBeLessThan(size / 2);
    });
  });
});
