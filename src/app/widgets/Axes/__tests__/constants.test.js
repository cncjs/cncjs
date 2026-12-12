/* eslint-env jest */
import { normalizeHexColor } from 'app/lib/color-utils';

describe('Axes position colors', () => {
  test('normalizes a custom hex color', () => {
    expect(normalizeHexColor('#b7418e')).toBe('#b7418e');
    expect(normalizeHexColor('#B7418E')).toBe('#B7418E');
  });

  test('falls back to the default for missing or invalid values', () => {
    [undefined, null, '', 'default', 'green', '#abc', '#aabbccdd', 123].forEach(value => {
      expect(normalizeHexColor(value)).toBeNull();
    });
  });
});
