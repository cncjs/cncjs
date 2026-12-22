import {
  type KeyValueStorage,
  getBrowserStorage,
  readItem,
  removeItem,
  writeItem,
} from './storage';

/**
 * Per-device UI mode. The choice lives in localStorage of this browser, never on the server,
 * so a workshop tablet can run the tablet UI while the desktop keeps the desktop UI.
 */
export type UiMode = 'desktop' | 'tablet';

export const UI_MODE_KEY = 'cncjs.ui.mode';
export const TABLET_SUGGESTION_DISMISSED_KEY = 'cncjs.ui.tabletSuggestionDismissed';

/** Widest viewport (CSS px) that still gets the "try the Tablet UI" suggestion. */
export const SUGGESTION_MAX_WIDTH = 1366;

export const TABLET_ROUTE = '/tablet';
export const DESKTOP_ROUTE = '/workspace';

/** Desktop routes that send a device in tablet mode to the tablet UI. Settings stay reachable. */
const TABLET_REDIRECT_PATHS = ['/', '/workspace'];

export const isUiMode = (value: unknown): value is UiMode => value === 'desktop' || value === 'tablet';

/** Reads `ui=tablet|desktop` from a query string (with or without the leading `?`). */
export const parseUiParam = (query: string): UiMode | null => {
  const value = new URLSearchParams(query.charAt(0) === '?' ? query.slice(1) : query).get('ui');
  return isUiMode(value) ? value : null;
};

/** Removes the `ui` parameter from a query string; returns '' or a string starting with '?'. */
export const stripUiParam = (query: string): string => {
  const params = new URLSearchParams(query.charAt(0) === '?' ? query.slice(1) : query);
  params.delete('ui');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
};

export const readUiMode = (storage: KeyValueStorage | null = getBrowserStorage()): UiMode => {
  const value = readItem(storage, UI_MODE_KEY);
  return isUiMode(value) ? value : 'desktop';
};

/**
 * Stores the mode. Choosing the desktop UI explicitly also silences the tablet suggestion,
 * otherwise the banner would nag a person who just chose.
 */
export const setUiMode = (mode: UiMode, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, UI_MODE_KEY, mode);
  if (mode === 'desktop') {
    writeItem(storage, TABLET_SUGGESTION_DISMISSED_KEY, '1');
  }
};

/** Applies `?ui=` of the page URL (if any) and returns the resulting mode. */
export const applyUiParam = (query: string, storage: KeyValueStorage | null = getBrowserStorage()): UiMode => {
  const requested = parseUiParam(query);
  if (requested) {
    setUiMode(requested, storage);
    return requested;
  }
  return readUiMode(storage);
};

/** Where a desktop route should be sent for the current mode, or null to stay. */
export const getTabletRedirect = (pathname: string, mode: UiMode): string | null => (
  mode === 'tablet' && TABLET_REDIRECT_PATHS.includes(pathname) ? TABLET_ROUTE : null
);

export const isSuggestionDismissed = (storage: KeyValueStorage | null = getBrowserStorage()): boolean => (
  readItem(storage, TABLET_SUGGESTION_DISMISSED_KEY) === '1'
);

export const dismissTabletSuggestion = (storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, TABLET_SUGGESTION_DISMISSED_KEY, '1');
};

export const resetUiMode = (storage: KeyValueStorage | null = getBrowserStorage()): void => {
  removeItem(storage, UI_MODE_KEY);
  removeItem(storage, TABLET_SUGGESTION_DISMISSED_KEY);
};

export interface SuggestionInput {
  mode: UiMode;
  touchPrimary: boolean;
  viewportWidth: number;
  dismissed: boolean;
}

/** Suggest the tablet UI only on touch-primary devices with a tablet-sized viewport that did not opt out. */
export const shouldSuggestTablet = ({ mode, touchPrimary, viewportWidth, dismissed }: SuggestionInput): boolean => (
  mode === 'desktop' && touchPrimary && viewportWidth <= SUGGESTION_MAX_WIDTH && !dismissed
);

/** The primary pointer is coarse (finger) and nothing hovers: phones and tablets, not touch-laptops. */
export const isTouchPrimary = (win: Pick<Window, 'matchMedia'> | undefined = typeof window === 'undefined' ? undefined : window): boolean => {
  try {
    return !!win && typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
};

/** Switches this device to `mode` and navigates there. `history` is react-router's. */
export const switchUiMode = (
  mode: UiMode,
  history: { push(path: string): void },
  storage: KeyValueStorage | null = getBrowserStorage(),
): void => {
  setUiMode(mode, storage);
  history.push(mode === 'tablet' ? TABLET_ROUTE : DESKTOP_ROUTE);
};
