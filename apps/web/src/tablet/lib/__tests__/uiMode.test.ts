/* eslint-env jest */
import { createMemoryStorage } from '../storage';
import {
  SUGGESTION_MAX_WIDTH,
  TABLET_SUGGESTION_DISMISSED_KEY,
  UI_MODE_KEY,
  applyUiParam,
  dismissTabletSuggestion,
  getTabletRedirect,
  isSuggestionDismissed,
  isTouchPrimary,
  parseUiParam,
  readUiMode,
  setUiMode,
  shouldSuggestTablet,
  stripUiParam,
  switchUiMode,
} from '../uiMode';

describe('ui mode parameter', () => {
  it('parses ui=tablet and ui=desktop, with or without the leading question mark', () => {
    expect(parseUiParam('?ui=tablet')).toBe('tablet');
    expect(parseUiParam('lang=en&ui=desktop')).toBe('desktop');
  });

  it('ignores missing and unknown values', () => {
    expect(parseUiParam('')).toBeNull();
    expect(parseUiParam('?ui=phone')).toBeNull();
    expect(parseUiParam('?lang=en')).toBeNull();
  });

  it('strips only the ui parameter', () => {
    expect(stripUiParam('?ui=tablet')).toBe('');
    expect(stripUiParam('?lang=de&ui=tablet')).toBe('?lang=de');
    expect(stripUiParam('?lang=de')).toBe('?lang=de');
  });
});

describe('stored mode', () => {
  it('defaults to desktop', () => {
    expect(readUiMode(createMemoryStorage())).toBe('desktop');
    expect(readUiMode(null)).toBe('desktop');
  });

  it('?ui= sets the mode and is remembered for later visits without it', () => {
    const storage = createMemoryStorage();
    expect(applyUiParam('?ui=tablet', storage)).toBe('tablet');
    expect(applyUiParam('', storage)).toBe('tablet');
    expect(applyUiParam('?ui=desktop', storage)).toBe('desktop');
    expect(applyUiParam('', storage)).toBe('desktop');
  });

  it('ignores a corrupt stored value', () => {
    expect(readUiMode(createMemoryStorage({ [UI_MODE_KEY]: 'banana' }))).toBe('desktop');
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
 throw new Error('denied');
},
      setItem: () => {
 throw new Error('denied');
},
      removeItem: () => {
 throw new Error('denied');
},
    };
    expect(() => setUiMode('tablet', broken)).not.toThrow();
    expect(readUiMode(broken)).toBe('desktop');
    expect(isSuggestionDismissed(broken)).toBe(false);
  });

  it('choosing desktop explicitly silences the suggestion, choosing tablet does not touch it', () => {
    const storage = createMemoryStorage();
    setUiMode('tablet', storage);
    expect(isSuggestionDismissed(storage)).toBe(false);
    setUiMode('desktop', storage);
    expect(storage.getItem(TABLET_SUGGESTION_DISMISSED_KEY)).toBe('1');
  });
});

describe('redirect', () => {
  it('sends the desktop entry routes to /tablet in tablet mode only', () => {
    expect(getTabletRedirect('/', 'tablet')).toBe('/tablet');
    expect(getTabletRedirect('/workspace', 'tablet')).toBe('/tablet');
    expect(getTabletRedirect('/settings', 'tablet')).toBeNull();
    expect(getTabletRedirect('/workspace', 'desktop')).toBeNull();
    expect(getTabletRedirect('/tablet', 'tablet')).toBeNull();
  });
});

describe('suggestion', () => {
  const base = { mode: 'desktop' as const, touchPrimary: true, viewportWidth: 1180, dismissed: false };

  it('is shown on touch-primary, tablet-sized, desktop-mode, not dismissed', () => {
    expect(shouldSuggestTablet(base)).toBe(true);
    expect(shouldSuggestTablet({ ...base, viewportWidth: SUGGESTION_MAX_WIDTH })).toBe(true);
  });

  it.each([
    ['mouse device', { touchPrimary: false }],
    ['wide viewport', { viewportWidth: SUGGESTION_MAX_WIDTH + 1 }],
    ['already tablet mode', { mode: 'tablet' as const }],
    ['dismissed', { dismissed: true }],
  ])('is not shown for %s', (_name, patch) => {
    expect(shouldSuggestTablet({ ...base, ...patch })).toBe(false);
  });

  it('remembers the dismissal', () => {
    const storage = createMemoryStorage();
    expect(isSuggestionDismissed(storage)).toBe(false);
    dismissTabletSuggestion(storage);
    expect(isSuggestionDismissed(storage)).toBe(true);
  });

  it('detects a coarse primary pointer', () => {
    const win = (matches: boolean) => ({ matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' && matches }) } as unknown as Window);
    expect(isTouchPrimary(win(true))).toBe(true);
    expect(isTouchPrimary(win(false))).toBe(false);
    expect(isTouchPrimary(undefined)).toBe(false);
  });
});

describe('switchUiMode', () => {
  it('stores the mode and navigates', () => {
    const storage = createMemoryStorage();
    const history = { push: jest.fn() };
    switchUiMode('tablet', history, storage);
    expect(readUiMode(storage)).toBe('tablet');
    expect(history.push).toHaveBeenLastCalledWith('/tablet');
    switchUiMode('desktop', history, storage);
    expect(readUiMode(storage)).toBe('desktop');
    expect(history.push).toHaveBeenLastCalledWith('/workspace');
  });
});
