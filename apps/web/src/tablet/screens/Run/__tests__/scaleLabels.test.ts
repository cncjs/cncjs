/* eslint-env jest */
import {
  decimalsFor, formatTick, gridLabelStep, nextStep, niceStepUp, pickPlacement, pickVisible, scaleUnit, spacingLabelStep, ticksInRange
} from '../lib/scaleLabels';

describe('step selection', () => {
  it('rounds up to 1-2-5 and survives float noise', () => {
    expect(niceStepUp(0.3)).toBe(0.5);
    expect(niceStepUp(0.2)).toBe(0.2);
    expect(niceStepUp(0.1 + 0.1)).toBe(0.2);
    expect(niceStepUp(1)).toBe(1);
    expect(niceStepUp(1.01)).toBe(2);
    expect(niceStepUp(7)).toBe(10);
    expect(niceStepUp(0)).toBe(1);
    expect(niceStepUp(NaN)).toBe(1);
  });

  it('walks 1, 2, 5, 10', () => {
    expect(nextStep(1)).toBe(2);
    expect(nextStep(2)).toBe(5);
    expect(nextStep(5)).toBe(10);
    expect(nextStep(0.5)).toBe(1);
    expect(nextStep(0.2)).toBe(0.5);
  });

  it('follows the grid step: 10 mm grid gives 1 cm, 5 mm gives 0.5 cm, 20 mm gives 2 cm', () => {
    const range: Array<[number, number]> = [[-10, 80]];
    expect(gridLabelStep(10, range, 'cm')).toBe(1);
    expect(gridLabelStep(5, [[0, 40]], 'cm')).toBe(0.5);
    expect(gridLabelStep(20, [[0, 180]], 'cm')).toBe(2);
    expect(gridLabelStep(1, [[0, 9]], 'cm')).toBe(0.1);
  });

  it('thins the labels so no axis has more than ten', () => {
    // 3 m wide job with an (unrealistically) fine grid
    const step = gridLabelStep(10, [[0, 3000]], 'cm');
    expect(ticksInRange(0, 3000, step, 'cm').length).toBeLessThanOrEqual(10);
    expect(step).toBe(50);
    expect(ticksInRange(0, 100, gridLabelStep(10, [[0, 100]], 'cm'), 'cm').length).toBeLessThanOrEqual(10);
  });

  it('uses inches for G20 with nice inch steps', () => {
    expect(scaleUnit(true)).toBe('in');
    expect(scaleUnit(false)).toBe('cm');
    expect(scaleUnit(undefined)).toBe('cm');
    expect(gridLabelStep(10, [[0, 70]], 'in')).toBe(0.5);
    expect(gridLabelStep(100, [[0, 1000]], 'in')).toBe(5);
  });

  it('picks the 2D step from the pixel spacing', () => {
    // 2 px per mm: 64 px = 32 mm = 3.2 cm, so 5 cm
    expect(spacingLabelStep(2, 'cm', 64)).toBe(5);
    // zoomed in 40 px per mm: 64 px = 1.6 mm = 0.16 cm, so 0.2 cm
    expect(spacingLabelStep(40, 'cm', 64)).toBe(0.2);
    expect(spacingLabelStep(10, 'in', 64)).toBe(0.5);
  });
});

describe('ticks', () => {
  it('converts mm to cm values and keeps negative ranges', () => {
    expect(ticksInRange(-20, 30, 1, 'cm')).toEqual([
      { mm: -20, value: -2 }, { mm: -10, value: -1 }, { mm: 0, value: 0 }, { mm: 10, value: 1 }, { mm: 20, value: 2 }, { mm: 30, value: 3 }
    ]);
  });

  it('converts mm to inches', () => {
    const ticks = ticksInRange(0, 60, 1, 'in');
    expect(ticks.map((t) => t.value)).toEqual([0, 1, 2]);
    expect(ticks[1].mm).toBeCloseTo(25.4);
  });

  it('has no float noise in fractional steps', () => {
    expect(ticksInRange(0, 20, 0.5, 'cm').map((t) => t.value)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(ticksInRange(0, 3, 0.1, 'cm').map((t) => t.value)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('rejects an empty or invalid range', () => {
    expect(ticksInRange(5, 1, 1, 'cm')).toEqual([]);
    expect(ticksInRange(0, 10, 0, 'cm')).toEqual([]);
    expect(ticksInRange(NaN, 10, 1, 'cm')).toEqual([]);
  });
});

describe('number format', () => {
  it('derives the decimals from the step', () => {
    expect(decimalsFor(10)).toBe(0);
    expect(decimalsFor(1)).toBe(0);
    expect(decimalsFor(0.5)).toBe(1);
    expect(decimalsFor(0.2)).toBe(1);
    expect(decimalsFor(0.1)).toBe(1);
    expect(decimalsFor(0.05)).toBe(2);
    expect(decimalsFor(0.01)).toBe(2);
  });

  it('uses the decimal separator of the language', () => {
    expect(formatTick(0.5, 1, 'en')).toBe('0.5');
    expect(formatTick(0.5, 1, 'de')).toBe('0,5');
    expect(formatTick(1, 1, 'de')).toBe('1');
    expect(formatTick(0.25, 2, 'de')).toBe('0,25');
    expect(formatTick(12, 0, 'de')).toBe('12');
    expect(formatTick(1200, 0, 'de')).toBe('1200');
  });

  it('never shows negative zero and tolerates a bad locale', () => {
    expect(formatTick(-0.0001, 1, 'en')).toBe('0');
    expect(formatTick(-2, 0, 'en')).toBe('-2');
    expect(formatTick(1.5, 1, 'not a locale')).toBe('1.5');
  });
});

describe('pickVisible', () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };

  it('drops labels that overlap an earlier one, leave the bounds or touch an obstacle', () => {
    const rects = [
      { x: 10, y: 10, w: 30, h: 12 },
      { x: 35, y: 10, w: 30, h: 12 }, // overlaps the first
      { x: 60, y: 10, w: 30, h: 12 },
      { x: 190, y: 10, w: 30, h: 12 }, // outside
      { x: 100, y: 50, w: 30, h: 12 }, // under the obstacle
    ];
    expect(pickVisible(rects, bounds, [{ x: 95, y: 45, w: 20, h: 30 }])).toEqual([true, false, true, false, false]);
  });

  it('keeps the priority order: the first rect wins', () => {
    const a = { x: 0, y: 0, w: 20, h: 10 };
    const b = { x: 10, y: 0, w: 20, h: 10 };
    expect(pickVisible([b, a], bounds, [])).toEqual([true, false]);
  });
});

describe('pickPlacement', () => {
  const bounds = { x: 0, y: 0, w: 200, h: 100 };

  it('falls back to the inside candidate when the outside one leaves the canvas or hits an obstacle', () => {
    const outside = { x: -20, y: 40, w: 20, h: 10 };
    const inside = { x: 0, y: 40, w: 20, h: 10 };
    expect(pickPlacement([[outside, inside]], bounds, [])).toEqual([1]);
    const free = { x: 50, y: 40, w: 20, h: 10 };
    expect(pickPlacement([[free, inside]], bounds, [])).toEqual([0]);
    expect(pickPlacement([[free, inside]], bounds, [{ x: 40, y: 30, w: 50, h: 30 }])).toEqual([1]);
  });

  it('returns -1 when nothing fits', () => {
    expect(pickPlacement([[{ x: 500, y: 0, w: 5, h: 5 }]], bounds, [])).toEqual([-1]);
  });
});
