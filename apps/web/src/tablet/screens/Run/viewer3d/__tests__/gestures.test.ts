/* eslint-env jest */
import { presetState } from '../camera';
import {
  applyGesture, gestureKind, registerTap, wheelRatio, type Gesture
} from '../gestures';
import { gridSpec, niceStep } from '../grid';

const plate = { min: { x: 0, y: 0, z: -2 }, max: { x: 100, y: 50, z: 0 } };
const size = { width: 800, height: 600 };
const limits = { min: 1, max: 5000 };

describe('gesture kinds', () => {
  it('one finger rotates, two fingers pinch, right/middle/shift mouse pans', () => {
    expect(gestureKind(1, 'touch', 0, false)).toBe('rotate');
    expect(gestureKind(2, 'touch', 0, false)).toBe('pinch');
    expect(gestureKind(1, 'mouse', 0, false)).toBe('rotate');
    expect(gestureKind(1, 'mouse', 2, false)).toBe('pan');
    expect(gestureKind(1, 'mouse', 1, false)).toBe('pan');
    expect(gestureKind(1, 'mouse', 0, true)).toBe('pan');
  });
});

describe('applyGesture', () => {
  const start = presetState('iso', plate, 1.3);

  it('is computed from the start state, so the same input gives the same camera', () => {
    const gesture: Gesture = { kind: 'rotate', start, from: [{ x: 100, y: 100 }] };
    const a = applyGesture(gesture, [{ x: 180, y: 130 }], size, limits);
    const b = applyGesture(gesture, [{ x: 180, y: 130 }], size, limits);
    expect(a).toEqual(b);
    expect(a.azimuth).not.toBe(start.azimuth);
  });

  it('pinch out zooms in, pinch in zooms out, midpoint movement pans', () => {
    const from = [{ x: 300, y: 300 }, { x: 400, y: 300 }];
    const gesture: Gesture = { kind: 'pinch', start, from };
    const out = applyGesture(gesture, [{ x: 250, y: 300 }, { x: 450, y: 300 }], size, limits);
    expect(out.distance).toBeCloseTo(start.distance / 2, 5);
    const together = applyGesture(gesture, [{ x: 325, y: 300 }, { x: 375, y: 300 }], size, limits);
    expect(together.distance).toBeCloseTo(start.distance * 2, 5);
    const moved = applyGesture(gesture, [{ x: 400, y: 300 }, { x: 500, y: 300 }], size, limits);
    expect(moved.target).not.toEqual(start.target);
    expect(moved.distance).toBeCloseTo(start.distance, 5);
  });

  it('without pointers it returns the start state', () => {
    expect(applyGesture({ kind: 'rotate', start, from: [] }, [], size, limits)).toBe(start);
  });
});

describe('wheel and taps', () => {
  it('wheel up zooms in, down zooms out, and a huge delta is bounded', () => {
    expect(wheelRatio(-100)).toBeGreaterThan(1);
    expect(wheelRatio(100)).toBeLessThan(1);
    expect(wheelRatio(1e6)).toBeGreaterThan(0.5);
  });

  it('two quick taps close together are a double tap; slow, far or moved taps are not', () => {
    const first = registerTap(null, { x: 10, y: 10 }, 1000, 2, 80);
    expect(first.double).toBe(false);
    expect(registerTap(first.last, { x: 20, y: 12 }, 1200, 2, 80).double).toBe(true);
    expect(registerTap(first.last, { x: 10, y: 10 }, 1600, 2, 80).double).toBe(false);
    expect(registerTap(first.last, { x: 300, y: 10 }, 1200, 2, 80).double).toBe(false);
    expect(registerTap(first.last, { x: 10, y: 10 }, 1200, 40, 80).double).toBe(false); // a drag
    expect(registerTap(first.last, { x: 10, y: 10 }, 1200, 2, 900).double).toBe(false); // a long press
  });
});

describe('grid', () => {
  it('uses 1, 2, 5 steps', () => {
    expect(niceStep(0.8)).toBe(1);
    expect(niceStep(1.5)).toBe(2);
    expect(niceStep(3)).toBe(5);
    expect(niceStep(7)).toBe(10);
    expect(niceStep(0)).toBe(10);
  });

  it('covers the job with a margin and snaps to the step', () => {
    const spec = gridSpec(plate);
    expect(spec.step).toBe(10);
    expect(spec.minX).toBeLessThan(0);
    expect(spec.maxX).toBeGreaterThan(100);
    expect(spec.minX % spec.step).toBeCloseTo(0, 9);
  });

  it('has a default plate for no job', () => {
    expect(gridSpec(null).maxX).toBeGreaterThan(100);
  });
});
