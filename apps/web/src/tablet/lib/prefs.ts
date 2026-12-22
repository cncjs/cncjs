/**
 * Per-device tablet preferences (Settings screen): jog presets, DRO decimals, keep-awake, macro confirmation.
 * Stored as one JSON object in localStorage (`cncjs.tablet.prefs`), every access wrapped in try/catch.
 * Pure parsing/validation lives here and is unit tested; `tabletPrefs` is the small observable store the screens share.
 *
 * Color mode keeps its own key (`colorPref.ts`), the selected jog step/feed and the jog mode keep theirs
 * (`screens/Jog/jogLogic.ts`): both existed before and stay valid. The language preference is stored here
 * but applied through the i18n detector (`language.ts`).
 */
import {
  type KeyValueStorage, getBrowserStorage, readItem, removeItem, writeItem,
} from './storage';

export type Units = 'mm' | 'in';
export type LanguagePref = 'auto' | 'de' | 'en';

export const PREFS_KEY = 'cncjs.tablet.prefs';
/** The preset rows have five slots on the Jog screen. */
export const PRESET_COUNT = 5;

export const STEP_LIMITS: Record<Units, { min: number; max: number }> = {
  mm: { min: 0.001, max: 1000 },
  in: { min: 0.0001, max: 40 },
};
export const FEED_LIMITS: Record<Units, { min: number; max: number }> = {
  mm: { min: 1, max: 20000 },
  in: { min: 0.1, max: 800 },
};

/** Same bound as the Spindle sheet's speed field. */
const SPINDLE_SPEED_LIMIT = 1000000;

export const DECIMAL_CHOICES: Record<Units, readonly [number, number]> = { mm: [3, 2], in: [4, 3] };

export const DEFAULT_STEP_PRESETS: Record<Units, readonly number[]> = {
  mm: [0.01, 0.1, 1, 10, 100],
  in: [0.001, 0.01, 0.1, 1, 4],
};
export const DEFAULT_FEED_PRESETS: Record<Units, readonly number[]> = {
  mm: [100, 500, 1000, 2000, 3000],
  in: [5, 20, 50, 100, 120],
};

export type ProbeCommand = 'G38.2' | 'G38.3' | 'G38.4' | 'G38.5';
export const PROBE_COMMANDS: readonly ProbeCommand[] = ['G38.2', 'G38.3', 'G38.4', 'G38.5'];

/** Z probing settings. All lengths and the feed are stored in mm (mm/min) and shown in the machine's units. */
export interface ProbePrefs {
  command: ProbeCommand;
  /** Touch plate thickness: the Z value the touch point gets. */
  plateHeight: number;
  /** Maximum travel of the probe move. */
  depth: number;
  feed: number;
  /** Distance the tool lifts off after the contact. */
  retraction: number;
}

export const PROBE_LIMITS = {
  plateHeight: { min: 0, max: 1000 },
  depth: { min: 0.001, max: 1000 },
  feed: { min: 1, max: 20000 },
  retraction: { min: 0, max: 1000 },
} as const;

/** The defaults of the desktop Probe widget. */
export const defaultProbePrefs = (): ProbePrefs => ({
  command: 'G38.2', plateHeight: 10, depth: 10, feed: 20, retraction: 4,
});

export interface TabletPrefs {
  stepPresets: Record<Units, number[]>;
  feedPresets: Record<Units, number[]>;
  /** Selection used when the stored Jog selection is not in the list (and on a fresh device). */
  defaultStep: Record<Units, number>;
  defaultFeed: Record<Units, number>;
  decimals: Record<Units, number>;
  keepAwake: boolean;
  confirmMotionMacros: boolean;
  /** Last spindle speed used in the Spindle sheet (S word, 0 = none). */
  spindleSpeed: number;
  language: LanguagePref;
  probe: ProbePrefs;
}

export const defaultTabletPrefs = (): TabletPrefs => ({
  stepPresets: { mm: [...DEFAULT_STEP_PRESETS.mm], in: [...DEFAULT_STEP_PRESETS.in] },
  feedPresets: { mm: [...DEFAULT_FEED_PRESETS.mm], in: [...DEFAULT_FEED_PRESETS.in] },
  defaultStep: { mm: 1, in: 0.1 },
  defaultFeed: { mm: 1000, in: 50 },
  decimals: { mm: 3, in: 4 },
  keepAwake: false,
  confirmMotionMacros: true,
  spindleSpeed: 1000,
  language: 'auto',
  probe: defaultProbePrefs(),
});

const round = (value: number): number => Number(value.toFixed(4));

export type PresetError = 'count' | 'number' | 'range' | 'duplicate';

/**
 * Validates an edited preset list: exactly five finite numbers inside the limits, no duplicates.
 * Returns the sorted, rounded list or the reason it was refused.
 */
export const validatePresets = (
  values: readonly unknown[], limits: { min: number; max: number },
): { ok: true; values: number[] } | { ok: false; error: PresetError } => {
  if (values.length !== PRESET_COUNT) {
    return { ok: false, error: 'count' };
  }
  const numbers: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ok: false, error: 'number' };
    }
    const rounded = round(value);
    if (rounded < limits.min || rounded > limits.max) {
      return { ok: false, error: 'range' };
    }
    numbers.push(rounded);
  }
  const sorted = numbers.sort((a, b) => a - b);
  if (new Set(sorted).size !== sorted.length) {
    return { ok: false, error: 'duplicate' };
  }
  return { ok: true, values: sorted };
};

/** Parses a typed number: accepts a decimal comma; empty or garbage gives NaN. */
export const parseNumberInput = (text: string): number => {
  const trimmed = text.trim().replace(',', '.');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : NaN;
};

/** The preset closest to `wanted`, or `fallback` when the list is empty. */
export const snapToPresets = (presets: readonly number[], wanted: number, fallback: number): number => {
  if (presets.includes(wanted)) {
    return wanted;
  }
  if (presets.length === 0) {
    return fallback;
  }
  return presets.reduce((best, value) => (Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best));
};

/** A stored selection that is still in the (possibly edited) list, else the default selection. */
export const pickSelection = (presets: readonly number[], stored: unknown, fallback: number): number => (
  typeof stored === 'number' && presets.includes(stored) ? stored : snapToPresets(presets, fallback, presets[0])
);

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

const readList = (source: unknown, limits: { min: number; max: number }, fallback: readonly number[]): number[] => {
  if (Array.isArray(source)) {
    const result = validatePresets(source, limits);
    if (result.ok) {
      return result.values;
    }
  }
  return [...fallback];
};

/** Reads whatever was stored: unknown or invalid parts fall back to the defaults, nothing throws. */
export const parseTabletPrefs = (raw: string | null): TabletPrefs => {
  const prefs = defaultTabletPrefs();
  if (!raw) {
    return prefs;
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return prefs;
  }
  if (!isObject(data)) {
    return prefs;
  }
  (['mm', 'in'] as const).forEach((units) => {
    const steps = isObject(data.stepPresets) ? data.stepPresets[units] : undefined;
    const feeds = isObject(data.feedPresets) ? data.feedPresets[units] : undefined;
    prefs.stepPresets[units] = readList(steps, STEP_LIMITS[units], DEFAULT_STEP_PRESETS[units]);
    prefs.feedPresets[units] = readList(feeds, FEED_LIMITS[units], DEFAULT_FEED_PRESETS[units]);
    const defaultStep = isObject(data.defaultStep) ? data.defaultStep[units] : undefined;
    const defaultFeed = isObject(data.defaultFeed) ? data.defaultFeed[units] : undefined;
    prefs.defaultStep[units] = pickSelection(prefs.stepPresets[units], defaultStep, prefs.defaultStep[units]);
    prefs.defaultFeed[units] = pickSelection(prefs.feedPresets[units], defaultFeed, prefs.defaultFeed[units]);
    const decimals = isObject(data.decimals) ? data.decimals[units] : undefined;
    if (typeof decimals === 'number' && DECIMAL_CHOICES[units].includes(decimals)) {
      prefs.decimals[units] = decimals;
    }
  });
  if (typeof data.keepAwake === 'boolean') {
    prefs.keepAwake = data.keepAwake;
  }
  if (typeof data.confirmMotionMacros === 'boolean') {
    prefs.confirmMotionMacros = data.confirmMotionMacros;
  }
  if (typeof data.spindleSpeed === 'number' && Number.isFinite(data.spindleSpeed) && data.spindleSpeed >= 0 && data.spindleSpeed <= SPINDLE_SPEED_LIMIT) {
    prefs.spindleSpeed = data.spindleSpeed;
  }
  if (data.language === 'auto' || data.language === 'de' || data.language === 'en') {
    prefs.language = data.language;
  }
  if (isObject(data.probe)) {
    const stored = data.probe;
    const probe = prefs.probe;
    if (PROBE_COMMANDS.includes(stored.command as ProbeCommand)) {
      probe.command = stored.command as ProbeCommand;
    }
    (['plateHeight', 'depth', 'feed', 'retraction'] as const).forEach((key) => {
      const value = stored[key];
      const { min, max } = PROBE_LIMITS[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) {
        probe[key] = round(value);
      }
    });
  }
  return prefs;
};

export const loadTabletPrefs = (storage: KeyValueStorage | null = getBrowserStorage()): TabletPrefs => (
  parseTabletPrefs(readItem(storage, PREFS_KEY))
);

export const saveTabletPrefs = (prefs: TabletPrefs, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, PREFS_KEY, JSON.stringify(prefs));
};

export const clearTabletPrefs = (storage: KeyValueStorage | null = getBrowserStorage()): void => {
  removeItem(storage, PREFS_KEY);
};

type Listener = (prefs: TabletPrefs) => void;

/** Observable holder of the current prefs. Class components subscribe in componentDidMount. */
export class TabletPrefsStore {
  private prefs: TabletPrefs;

  private listeners = new Set<Listener>();

  constructor(private readonly storage: KeyValueStorage | null = getBrowserStorage()) {
    this.prefs = loadTabletPrefs(storage);
  }

  get(): TabletPrefs {
    return this.prefs;
  }

  update(change: (prefs: TabletPrefs) => TabletPrefs): void {
    this.prefs = change(this.prefs);
    saveTabletPrefs(this.prefs, this.storage);
    this.emit();
  }

  /** Back to the defaults and the stored value removed. */
  reset(): void {
    this.prefs = defaultTabletPrefs();
    clearTabletPrefs(this.storage);
    this.emit();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach((listener) => listener(this.prefs));
  }
}

export const tabletPrefs = new TabletPrefsStore();
