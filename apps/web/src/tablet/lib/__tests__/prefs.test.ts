/* eslint-env jest */
import {
  DEFAULT_STEP_PRESETS, PREFS_KEY, TabletPrefsStore, defaultTabletPrefs, loadTabletPrefs, parseNumberInput, parseTabletPrefs,
  pickSelection, saveTabletPrefs, snapToPresets, validatePresets,
} from '../prefs';
import { createMemoryStorage } from '../storage';
import { PREFS_KEY as JOG_KEY, loadPrefs } from '../../screens/Jog/jogLogic';

const mm = { min: 0.001, max: 1000 };

describe('probe prefs', () => {
  it('defaults to the desktop Probe widget values', () => {
    expect(defaultTabletPrefs().probe).toEqual({
      command: 'G38.2', plateHeight: 10, depth: 10, feed: 20, retraction: 4,
    });
  });

  it('reads stored values and falls back per field for invalid ones', () => {
    const raw = JSON.stringify({ probe: { command: 'G38.4', depth: 5.5, feed: -3, plateHeight: 'x', retraction: 0 } });
    expect(parseTabletPrefs(raw).probe).toEqual({
      command: 'G38.4', depth: 5.5, feed: 20, plateHeight: 10, retraction: 0,
    });
    expect(parseTabletPrefs(JSON.stringify({ probe: { command: 'G1' } })).probe.command).toBe('G38.2');
  });
});

describe('tablet prefs defaults and parsing', () => {
  it('has the built-in jog values as defaults', () => {
    const prefs = defaultTabletPrefs();
    expect(prefs.stepPresets.mm).toEqual([0.01, 0.1, 1, 10, 100]);
    expect(prefs.feedPresets.in).toEqual([5, 20, 50, 100, 120]);
    expect(prefs.defaultStep).toEqual({ mm: 1, in: 0.1 });
    expect(prefs.decimals).toEqual({ mm: 3, in: 4 });
    expect(prefs.keepAwake).toBe(false);
    expect(prefs.confirmMotionMacros).toBe(true);
    expect(prefs.language).toBe('auto');
  });

  it('returns the defaults for nothing, garbage and non-objects', () => {
    expect(parseTabletPrefs(null)).toEqual(defaultTabletPrefs());
    expect(parseTabletPrefs('{not json')).toEqual(defaultTabletPrefs());
    expect(parseTabletPrefs('[1,2]')).toEqual(defaultTabletPrefs());
    expect(parseTabletPrefs('"x"')).toEqual(defaultTabletPrefs());
  });

  it('round-trips a saved value', () => {
    const storage = createMemoryStorage();
    const prefs = defaultTabletPrefs();
    prefs.stepPresets.mm = [0.05, 0.5, 2, 5, 20];
    prefs.defaultStep.mm = 5;
    prefs.decimals = { mm: 2, in: 3 };
    prefs.keepAwake = true;
    prefs.confirmMotionMacros = false;
    prefs.spindleSpeed = 12000;
    prefs.language = 'de';
    saveTabletPrefs(prefs, storage);
    expect(loadTabletPrefs(storage)).toEqual(prefs);
  });

  it('drops invalid parts one by one', () => {
    const raw = JSON.stringify({
      stepPresets: { mm: [1, 2, 3], in: [0.5, 1, 2, 3, 4] }, // wrong count, valid
      feedPresets: { mm: [100, 100, 200, 300, 400], in: 'x' }, // duplicate, garbage
      defaultStep: { mm: 7, in: 3 }, // 7 is not in the list, 3 is
      decimals: { mm: 5, in: 3 }, // 5 not allowed
      keepAwake: 'yes',
      confirmMotionMacros: false,
      language: 'fr',
    });
    const prefs = parseTabletPrefs(raw);
    expect(prefs.stepPresets.mm).toEqual(DEFAULT_STEP_PRESETS.mm);
    expect(prefs.stepPresets.in).toEqual([0.5, 1, 2, 3, 4]);
    expect(prefs.feedPresets.mm).toEqual([100, 500, 1000, 2000, 3000]);
    expect(prefs.feedPresets.in).toEqual([5, 20, 50, 100, 120]);
    expect(prefs.defaultStep.mm).toBe(1);
    expect(prefs.defaultStep.in).toBe(3);
    expect(prefs.decimals).toEqual({ mm: 3, in: 3 });
    expect(prefs.keepAwake).toBe(false);
    expect(prefs.confirmMotionMacros).toBe(false);
    expect(prefs.language).toBe('auto');
  });

  it('keeps a valid stored spindle speed and drops invalid ones', () => {
    expect(defaultTabletPrefs().spindleSpeed).toBe(1000);
    expect(parseTabletPrefs(JSON.stringify({ spindleSpeed: 8000 })).spindleSpeed).toBe(8000);
    [-1, 'x', null, 2000000].forEach((spindleSpeed) => {
      expect(parseTabletPrefs(JSON.stringify({ spindleSpeed })).spindleSpeed).toBe(1000);
    });
  });

  it('sorts stored lists and keeps a default that stays valid', () => {
    const prefs = parseTabletPrefs(JSON.stringify({ stepPresets: { mm: [10, 1, 5, 0.5, 2] }, defaultStep: { mm: 5 } }));
    expect(prefs.stepPresets.mm).toEqual([0.5, 1, 2, 5, 10]);
    expect(prefs.defaultStep.mm).toBe(5);
  });

  it('survives unavailable storage', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(loadTabletPrefs(broken)).toEqual(defaultTabletPrefs());
    expect(() => saveTabletPrefs(defaultTabletPrefs(), broken)).not.toThrow();
    expect(loadTabletPrefs(null)).toEqual(defaultTabletPrefs());
  });
});

describe('migration from the stored prefs of earlier versions', () => {
  it('a device with only the old jog key keeps its selection and gets default presets', () => {
    const storage = createMemoryStorage({
      [JOG_KEY]: JSON.stringify({
        mode: 'continuous', primary: 'machine', step: { mm: 10, in: 1 }, feed: { mm: 2000, in: 100 },
      }),
    });
    const tablet = loadTabletPrefs(storage);
    expect(tablet).toEqual(defaultTabletPrefs());
    const jog = loadPrefs(storage, tablet);
    expect(jog).toEqual({
      mode: 'continuous', primary: 'machine', step: { mm: 10, in: 1 }, feed: { mm: 2000, in: 100 },
    });
    expect(storage.getItem(PREFS_KEY)).toBeNull();
  });

  it('a stored jog selection that left the edited list falls back to the default selection', () => {
    const tablet = defaultTabletPrefs();
    tablet.stepPresets.mm = [0.05, 0.5, 2, 5, 20];
    tablet.defaultStep.mm = 2;
    const storage = createMemoryStorage({ [JOG_KEY]: JSON.stringify({ step: { mm: 10, in: 0.1 } }) });
    expect(loadPrefs(storage, tablet).step).toEqual({ mm: 2, in: 0.1 });
  });
});

describe('validatePresets', () => {
  it('accepts five distinct numbers in range and sorts them', () => {
    expect(validatePresets([5, 1, 0.1, 10, 0.5], mm)).toEqual({ ok: true, values: [0.1, 0.5, 1, 5, 10] });
  });

  it('rounds to four decimals', () => {
    expect(validatePresets([0.12344, 1, 2, 3, 4], mm)).toEqual({ ok: true, values: [0.1234, 1, 2, 3, 4] });
  });

  it('refuses a wrong count, non-numbers, out of range values and duplicates', () => {
    expect(validatePresets([1, 2, 3], mm)).toEqual({ ok: false, error: 'count' });
    expect(validatePresets([1, 2, 3, 4, NaN], mm)).toEqual({ ok: false, error: 'number' });
    expect(validatePresets([1, 2, 3, 4, '5'], mm)).toEqual({ ok: false, error: 'number' });
    expect(validatePresets([0, 1, 2, 3, 4], mm)).toEqual({ ok: false, error: 'range' });
    expect(validatePresets([1, 2, 3, 4, 1001], mm)).toEqual({ ok: false, error: 'range' });
    expect(validatePresets([-1, 2, 3, 4, 5], mm)).toEqual({ ok: false, error: 'range' });
    expect(validatePresets([1, 2, 3, 4, 4], mm)).toEqual({ ok: false, error: 'duplicate' });
    expect(validatePresets([1, 2, 3, 4, Infinity], mm)).toEqual({ ok: false, error: 'number' });
  });
});

describe('number input and selections', () => {
  it('parses typed numbers, also with a decimal comma', () => {
    expect(parseNumberInput('0.5')).toBe(0.5);
    expect(parseNumberInput(' 2,5 ')).toBe(2.5);
    expect(parseNumberInput('.25')).toBe(0.25);
    expect(parseNumberInput('10')).toBe(10);
    expect(parseNumberInput('')).toBeNaN();
    expect(parseNumberInput('1e3')).toBeNaN();
    expect(parseNumberInput('abc')).toBeNaN();
    expect(parseNumberInput('1.2.3')).toBeNaN();
  });

  it('snaps to the nearest preset', () => {
    expect(snapToPresets([1, 5, 10], 6, 1)).toBe(5);
    expect(snapToPresets([1, 5, 10], 10, 1)).toBe(10);
    expect(snapToPresets([], 6, 3)).toBe(3);
  });

  it('keeps a stored selection that is in the list, else the nearest to the default', () => {
    expect(pickSelection([1, 5, 10], 5, 1)).toBe(5);
    expect(pickSelection([1, 5, 10], 7, 9)).toBe(10);
    expect(pickSelection([1, 5, 10], 'x', 1)).toBe(1);
  });
});

describe('TabletPrefsStore', () => {
  it('stores updates, notifies subscribers and resets to the defaults', () => {
    const storage = createMemoryStorage();
    const store = new TabletPrefsStore(storage);
    const seen: boolean[] = [];
    const unsubscribe = store.subscribe((prefs) => seen.push(prefs.keepAwake));
    store.update((p) => ({ ...p, keepAwake: true }));
    expect(store.get().keepAwake).toBe(true);
    expect(loadTabletPrefs(storage).keepAwake).toBe(true);
    store.reset();
    expect(store.get()).toEqual(defaultTabletPrefs());
    expect(storage.getItem(PREFS_KEY)).toBeNull();
    unsubscribe();
    store.update((p) => ({ ...p, keepAwake: true }));
    expect(seen).toEqual([true, false]);
  });
});
