/* eslint-env jest */
import { DEFAULT_COLOR_MODE, COLOR_MODES, applyColorMode, applyColorModeFromState, normalizeColorMode } from '../theme';

const installDocument = (dark = false) => {
  const attributes = new Map();
  const listeners = new Set();
  const media = {
    matches: dark,
    addEventListener: (name, callback) => listeners.add(callback),
    removeEventListener: (name, callback) => listeners.delete(callback)
  };
  global.document = { documentElement: { setAttribute: (name, value) => attributes.set(name, value) } };
  global.window = { matchMedia: () => media };
  return { attributes, listeners, media };
};

afterEach(() => {
  if (global.document) {
    applyColorMode('light');
  }
  delete global.document;
  delete global.window;
});

describe('color mode', () => {
  test('System is the default and all color modes are known', () => {
    expect(DEFAULT_COLOR_MODE).toBe('system');
    expect(COLOR_MODES).toEqual(['system', 'light', 'dark']);
  });

  test.each([undefined, null, '', 'purple', 42])('invalid preference %p falls back to system', (value) => {
    expect(normalizeColorMode(value)).toBe('system');
  });

  test.each(['system', 'light', 'dark'])('preserves %s preference', (value) => {
    expect(normalizeColorMode(value)).toBe(value);
  });

  test.each([false, true])('System resolves the initial browser preference %s', (dark) => {
    const { attributes } = installDocument(dark);
    applyColorMode('system');
    expect(attributes.get('data-color-mode')).toBe(dark ? 'dark' : 'light');
  });

  test('System follows changes and explicit modes stop following', () => {
    const { attributes, listeners } = installDocument();
    applyColorMode('system');
    expect(listeners.size).toBe(1);
    listeners.forEach(listener => listener({ matches: true }));
    expect(attributes.get('data-color-mode')).toBe('dark');
    applyColorMode('light');
    expect(listeners.size).toBe(0);
    expect(attributes.get('data-color-mode')).toBe('light');
    applyColorMode('system');
    applyColorMode('system');
    expect(listeners.size).toBe(1);
    applyColorMode('dark');
    expect(listeners.size).toBe(0);
    expect(attributes.get('data-color-mode')).toBe('dark');
  });

  test.each([
    [{ body: { colorMode: 'dark' } }, 'dark'],
    [{ body: { colorMode: 'light' } }, 'light'],
    [{ body: { colorMode: 'system' } }, 'dark'],
    [{ body: { colorMode: 'bogus' } }, 'dark'],
    [{ body: {} }, 'dark'],
    [{}, 'dark'],
    [undefined, 'dark']
  ])('applies saved preference from %j', (res, expected) => {
    const { attributes } = installDocument(true);
    applyColorModeFromState(res);
    expect(attributes.get('data-color-mode')).toBe(expected);
  });
});
