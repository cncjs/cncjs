/* eslint-env jest */
import { normalizeHexColor } from '../color-utils';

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
