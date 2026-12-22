/* eslint-env jest */
import {
  MAX_ELEVATION, MIN_ELEVATION, PRESET_ANGLES, cameraBasis, distanceLimits, fitDistance, matchPreset, panned,
  positionOf, presetState, refit, rotated, sceneBox, worldPerPixel, zoomed
} from '../camera';

const plate = { min: { x: 0, y: 0, z: -2 }, max: { x: 100, y: 50, z: 0 } };

describe('camera presets', () => {
  it('Top looks down with +Y up on the screen', () => {
    const state = presetState('top', plate, 1.6);
    const { up, right } = cameraBasis(state.azimuth, state.elevation);
    expect(up.y).toBeGreaterThan(0.99);
    expect(right.x).toBeCloseTo(1, 5);
    expect(positionOf(state).z).toBeGreaterThan(state.target.z);
  });

  it('Front looks along +Y with +Z up, Right looks along -X with Y to the right', () => {
    const front = cameraBasis(PRESET_ANGLES.front.azimuth, PRESET_ANGLES.front.elevation);
    expect(front.forward.y).toBeCloseTo(1, 5);
    expect(front.up.z).toBeCloseTo(1, 5);
    const side = cameraBasis(PRESET_ANGLES.right.azimuth, PRESET_ANGLES.right.elevation);
    expect(side.forward.x).toBeCloseTo(-1, 5);
    expect(side.right.y).toBeCloseTo(1, 5);
  });

  it('every preset targets the center of the job', () => {
    (['iso', 'top', 'front', 'right'] as const).forEach((preset) => {
      expect(presetState(preset, plate, 1.5).target).toEqual({ x: 50, y: 25, z: -1 });
    });
  });

  it('matchPreset recognises a preset and reports custom otherwise', () => {
    expect(matchPreset(presetState('front', plate, 1))).toBe('front');
    expect(matchPreset({ ...presetState('front', plate, 1), azimuth: 0.3 })).toBe('custom');
  });
});

describe('fit', () => {
  it('keeps all corners inside the frustum and is tight for the limiting corner', () => {
    const aspect = 1.6;
    const state = presetState('top', plate, aspect);
    // the plate is 100 x 50: the width limits at this aspect
    const tanH = Math.tan((38 * Math.PI) / 360) * aspect;
    const halfWidth = 50;
    const depthToPlate = state.distance - 0; // top face z=0 is 1 mm closer than the center (z=-1)
    expect(halfWidth / (tanH * (depthToPlate - 1))).toBeLessThan(1);
    expect(halfWidth / (tanH * (depthToPlate - 1))).toBeGreaterThan(0.8);
  });

  it('a wider card needs less distance than a narrow one for a wide job', () => {
    expect(fitDistance(plate, -Math.PI / 2, MAX_ELEVATION, 2)).toBeLessThan(fitDistance(plate, -Math.PI / 2, MAX_ELEVATION, 0.6));
  });

  it('refit keeps the angles and resets target and distance', () => {
    const moved = { ...presetState('iso', plate, 1.5), distance: 5, target: { x: 9, y: 9, z: 9 } };
    const fitted = refit(moved, plate, 1.5);
    expect(fitted.azimuth).toBe(moved.azimuth);
    expect(fitted.target).toEqual({ x: 50, y: 25, z: -1 });
    expect(fitted.distance).toBeGreaterThan(50);
  });

  it('handles no job and a single point', () => {
    expect(presetState('iso', null, 1).distance).toBeGreaterThan(0);
    const point = { min: { x: 5, y: 5, z: 5 }, max: { x: 5, y: 5, z: 5 } };
    expect(Number.isFinite(presetState('top', point, 1).distance)).toBe(true);
    expect(sceneBox(point).max.x - sceneBox(point).min.x).toBeGreaterThanOrEqual(1);
  });
});

describe('gesture math', () => {
  const start = presetState('iso', plate, 1.5);

  it('rotation turns the azimuth and clamps the elevation', () => {
    const turned = rotated(start, 100, 0);
    expect(turned.azimuth).toBeLessThan(start.azimuth);
    expect(rotated(start, 0, 100000).elevation).toBe(MAX_ELEVATION);
    expect(rotated(start, 0, -100000).elevation).toBe(MIN_ELEVATION);
  });

  it('panning moves the scene with the fingers (target moves the other way)', () => {
    const top = presetState('top', plate, 1.5);
    const right = panned(top, 100, 0, 800);
    expect(right.target.x).toBeLessThan(top.target.x);
    const down = panned(top, 0, 100, 800);
    expect(down.target.y).toBeGreaterThan(top.target.y); // content moves down, camera up-vector is +Y
    expect(top.target.x - right.target.x).toBeCloseTo(100 * worldPerPixel(top.distance, 800), 5);
  });

  it('zoom is clamped to the limits of the job', () => {
    const limits = distanceLimits(plate);
    expect(zoomed(start, 1e9, limits).distance).toBe(limits.min);
    expect(zoomed(start, 1e-9, limits).distance).toBe(limits.max);
    expect(zoomed(start, 2, limits).distance).toBeCloseTo(start.distance / 2, 6);
    expect(zoomed(start, 0, limits).distance).toBe(start.distance);
  });
});
