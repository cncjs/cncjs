/* eslint-env jest */
import { getDesktopBridge, isDesktop } from '../desktop';

afterEach(() => {
  delete global.window;
});

test('is not desktop in a browser, also with an Electron user agent', () => {
  global.window = { navigator: { userAgent: 'Mozilla/5.0 Electron/45.0.0' } };
  expect(getDesktopBridge()).toBeNull();
  expect(isDesktop()).toBe(false);
});

test('is not desktop without a window', () => {
  expect(getDesktopBridge()).toBeNull();
});

test('ignores an incomplete bridge', () => {
  global.window = { cncjsDesktop: { readUserConfig: () => {} } };
  expect(getDesktopBridge()).toBeNull();
});

test('returns the bridge exposed by the preload script', () => {
  const bridge = { readUserConfig: jest.fn(), writeUserConfig: jest.fn() };
  global.window = { cncjsDesktop: bridge };
  expect(getDesktopBridge()).toBe(bridge);
  expect(isDesktop()).toBe(true);
});
