/* eslint-env jest */
import {
  POSITION_COLOR_DEFAULT,
  POSITION_COLORS,
  normalizePositionColor
} from '../constants';

describe('Axes position colors', () => {
  test('offers the same choices as the Console text color, default first', () => {
    expect(POSITION_COLORS).toEqual(['default', 'green', 'amber', 'cyan']);
    expect(POSITION_COLORS[0]).toBe(POSITION_COLOR_DEFAULT);
  });

  test('keeps a known color', () => {
    POSITION_COLORS.forEach(name => {
      expect(normalizePositionColor(name)).toBe(name);
    });
  });

  test('falls back to the default for a missing or unknown value', () => {
    expect(normalizePositionColor(undefined)).toBe(POSITION_COLOR_DEFAULT);
    expect(normalizePositionColor(null)).toBe(POSITION_COLOR_DEFAULT);
    expect(normalizePositionColor('')).toBe(POSITION_COLOR_DEFAULT);
    expect(normalizePositionColor('magenta')).toBe(POSITION_COLOR_DEFAULT);
    expect(normalizePositionColor('Green')).toBe(POSITION_COLOR_DEFAULT);
  });
});
