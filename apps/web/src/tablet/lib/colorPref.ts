import {
  type KeyValueStorage,
  getBrowserStorage,
  readItem,
  writeItem,
} from './storage';

/** `auto` follows the global color mode (server setting, applied by app/lib/theme). The Cockpit design is dark first: a device without a stored choice gets `dark`. */
export type ColorPref = 'auto' | 'light' | 'dark';

export const DEFAULT_COLOR_PREF: ColorPref = 'dark';

export const COLOR_PREF_KEY = 'cncjs.tablet.colorMode';

export const isColorPref = (value: unknown): value is ColorPref => (
  value === 'auto' || value === 'light' || value === 'dark'
);

export const readColorPref = (storage: KeyValueStorage | null = getBrowserStorage()): ColorPref => {
  const value = readItem(storage, COLOR_PREF_KEY);
  return isColorPref(value) ? value : DEFAULT_COLOR_PREF;
};

export const writeColorPref = (pref: ColorPref, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, COLOR_PREF_KEY, pref);
};

/** The slice of an element the controller touches (`document.documentElement`). */
export interface ColorModeTarget {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

/**
 * Applies the per-device override on `<html data-color-mode>` while the tablet UI is mounted and
 * restores the global mode afterwards, so the desktop UI is not affected.
 */
export class ColorModeController {
  private globalMode: string | null;

  constructor(private readonly target: ColorModeTarget) {
    this.globalMode = target.getAttribute('data-color-mode');
  }

  /** `auto` goes back to the global mode captured at construction time. */
  apply(pref: ColorPref): void {
    if (pref === 'auto') {
      this.restore();
      return;
    }
    this.target.setAttribute('data-color-mode', pref);
  }

  restore(): void {
    this.target.setAttribute('data-color-mode', this.globalMode === 'dark' ? 'dark' : 'light');
  }

  /** The mode currently on screen. */
  current(): 'light' | 'dark' {
    return this.target.getAttribute('data-color-mode') === 'dark' ? 'dark' : 'light';
  }
}

type ColorPrefListener = (pref: ColorPref) => void;
const colorPrefListeners = new Set<ColorPrefListener>();

/** Notified by {@link changeColorPref}; the tablet root applies the mode, the Settings screen mirrors it. */
export const subscribeColorPref = (listener: ColorPrefListener): (() => void) => {
  colorPrefListeners.add(listener);
  return () => {
    colorPrefListeners.delete(listener);
  };
};

/** The one way to change the per-device color mode (menu toggle and Settings screen): stores it and tells the subscribers. */
export const changeColorPref = (pref: ColorPref, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeColorPref(pref, storage);
  colorPrefListeners.forEach((listener) => listener(pref));
};
