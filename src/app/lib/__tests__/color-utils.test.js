/* eslint-env jest */
import { getContrastRatio, getRelativeLuminance, normalizeHexColor, normalizeModeColors } from '../color-utils';

test('validates each mode independently without sharing a single color', () => {
  expect(normalizeModeColors('#abcdef')).toEqual({ dark: null, light: null });
  expect(normalizeModeColors({ light: '#abc', dark: '#aBcDef' })).toEqual({ dark: '#aBcDef', light: null });
});

test('computes WCAG contrast for theme tokens and picker values', () => {
  expect(getRelativeLuminance('#ff0000')).toBeCloseTo(0.2126, 4);
  expect(getContrastRatio('#000000', '#fff')).toBe(21);
  expect(getContrastRatio('#252526', '#252526')).toBe(1);
  expect(getContrastRatio('#33ff33', '#fff')).toBeCloseTo(1.36);
  expect(getContrastRatio('#fff', '#33ff33')).toBeCloseTo(1.36);
});

describe('normalizeHexColor', () => {
  test('preserves the case of a six-digit hex color', () => {
    expect(normalizeHexColor('#b7418e')).toBe('#b7418e');
    expect(normalizeHexColor('#B7418E')).toBe('#B7418E');
  });

  test('returns null for missing or invalid values', () => {
    [undefined, null, '', 'default', 'green', '#abc', '#aabbccdd', 123].forEach(value => {
      expect(normalizeHexColor(value)).toBeNull();
    });
  });
});
