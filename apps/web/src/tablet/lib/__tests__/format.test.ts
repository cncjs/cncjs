/* eslint-env jest */
import { feedForUnits, formatFixed } from '../format';

describe('formatFixed', () => {
  it('uses fixed decimals', () => {
    expect(formatFixed(1.5, 3)).toBe('1.500');
    expect(formatFixed(-12.3456, 2)).toBe('-12.35');
    expect(formatFixed(1200, 0)).toBe('1200');
  });

  it('never shows negative zero', () => {
    expect(formatFixed(-0.0004, 3)).toBe('0.000');
    expect(formatFixed(-0, 3)).toBe('0.000');
  });

  it('returns null for unknown values instead of zero', () => {
    expect(formatFixed(null, 3)).toBeNull();
    expect(formatFixed(undefined, 3)).toBeNull();
    expect(formatFixed(Number.NaN, 3)).toBeNull();
  });
});

describe('feedForUnits', () => {
  it('converts mm/min only for inches', () => {
    expect(feedForUnits(254, 'mm')).toBe(254);
    expect(feedForUnits(254, 'in')).toBeCloseTo(10);
  });
});
