/* eslint-env jest */
import {
  ColorModeController, changeColorPref, readColorPref, subscribeColorPref, writeColorPref, type ColorModeTarget,
} from '../colorPref';
import { createMemoryStorage } from '../storage';

const fakeHtml = (mode: string | null): ColorModeTarget & { mode: string | null } => {
  const el = {
    mode,
    getAttribute: (name: string) => (name === 'data-color-mode' ? el.mode : null),
    setAttribute: (name: string, value: string) => {
      if (name === 'data-color-mode') {
        el.mode = value;
      }
    },
  };
  return el;
};

describe('color preference', () => {
  it('defaults to dark and persists the choice', () => {
    const storage = createMemoryStorage();
    expect(readColorPref(storage)).toBe('dark');
    writeColorPref('light', storage);
    expect(readColorPref(storage)).toBe('light');
    expect(readColorPref(createMemoryStorage({ 'cncjs.tablet.colorMode': 'neon' }))).toBe('dark');
  });

  it('overrides the global mode and returns to it on auto and restore', () => {
    const html = fakeHtml('dark');
    const controller = new ColorModeController(html);
    controller.apply('light');
    expect(html.mode).toBe('light');
    expect(controller.current()).toBe('light');
    controller.apply('auto');
    expect(html.mode).toBe('dark');
    controller.apply('light');
    controller.restore();
    expect(html.mode).toBe('dark');
  });

  it('falls back to light when the global mode is missing', () => {
    const html = fakeHtml(null);
    const controller = new ColorModeController(html);
    controller.apply('dark');
    controller.apply('auto');
    expect(html.mode).toBe('light');
  });
});

describe('changeColorPref', () => {
  it('stores the choice and tells the subscribers until they unsubscribe', () => {
    const storage = createMemoryStorage();
    const seen: string[] = [];
    const unsubscribe = subscribeColorPref((pref) => seen.push(pref));
    changeColorPref('light', storage);
    expect(readColorPref(storage)).toBe('light');
    unsubscribe();
    changeColorPref('auto', storage);
    expect(seen).toEqual(['light']);
    expect(readColorPref(storage)).toBe('auto');
  });
});
