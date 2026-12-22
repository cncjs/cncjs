import { isKeyName } from './keys';

/** The actions a key can trigger. `jog:<axis><sign>` moves an axis, `macro:<id>` runs a macro. */
export const KEYPAD_FIXED_ACTIONS = [
  'jog:x+', 'jog:x-', 'jog:y+', 'jog:y-', 'jog:z+', 'jog:z-',
  'step:next', 'step:prev', 'mode:toggle',
  'cycle:start', 'feed:hold', 'program:start', 'program:stop',
  'homing', 'unlock', 'reset',
  'zero:x', 'zero:y', 'zero:z', 'zero:xy', 'zero:all',
  'goto:xy',
] as const;

export type KeypadFixedAction = typeof KEYPAD_FIXED_ACTIONS[number];

/** A fixed action or `macro:<id>`. */
export type KeypadAction = KeypadFixedAction | `macro:${string}`;

export type KeypadMode = 'step' | 'continuous';

export interface KeypadConfig {
  enabled: boolean;
  /** Path of the evdev node; empty = the first `/dev/input/by-id/*-event-kbd`. */
  device: string;
  /** Serial port the keypad drives; empty = the only open controller. */
  port: string;
  /** Initial mode after a restart (the keypad can toggle it at run time). */
  mode: KeypadMode;
  /** Step sizes in mm. */
  steps: number[];
  /** Feed rate in mm/min for step and continuous jogs. */
  feedrate: number;
  /** Key name (`KEY_KP8`) -> action. */
  mapping: Record<string, string>;
}

export const DEFAULT_KEYPAD_MAPPING: Readonly<Record<string, KeypadAction>> = {
  KEY_KP8: 'jog:y+',
  KEY_KP2: 'jog:y-',
  KEY_KP4: 'jog:x-',
  KEY_KP6: 'jog:x+',
  KEY_KP9: 'jog:z+',
  KEY_KP3: 'jog:z-',
  KEY_KP5: 'mode:toggle',
  KEY_KPPLUS: 'step:next',
  KEY_KPMINUS: 'step:prev',
  KEY_KP7: 'goto:xy',
  KEY_KP1: 'zero:all',
  KEY_KP0: 'feed:hold',
  KEY_KPENTER: 'cycle:start',
  KEY_KPDOT: 'program:stop',
  KEY_KPASTERISK: 'unlock',
};

export const DEFAULT_KEYPAD_CONFIG: Readonly<KeypadConfig> = {
  enabled: false,
  device: '',
  port: '',
  mode: 'step',
  steps: [0.01, 0.1, 1, 10],
  feedrate: 1000,
  mapping: { ...DEFAULT_KEYPAD_MAPPING },
};

export const MAX_STEPS = 12;
export const MAX_FEEDRATE = 20000;

export const isKeypadAction = (action: string): action is KeypadAction => (
  (KEYPAD_FIXED_ACTIONS as readonly string[]).includes(action) || /^macro:.{1,256}$/.test(action)
);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

/**
 * Turns whatever is in `.cncrc` (or in a REST body) into a valid config. Bad entries are dropped or
 * replaced by the default, never thrown on: a hand-edited file must not stop the server.
 * A missing `mapping` means the default mapping; an empty object means "no keys mapped".
 */
export const normalizeKeypadConfig = (raw: unknown): KeypadConfig => {
  const source = isRecord(raw) ? raw : {};
  const defaults = DEFAULT_KEYPAD_CONFIG;

  const steps = Array.isArray(source.steps)
    ? source.steps.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 1000)
    : [];
  const uniqueSteps = Array.from(new Set(steps)).slice(0, MAX_STEPS);

  const feedrate = typeof source.feedrate === 'number' && Number.isFinite(source.feedrate) && source.feedrate > 0
    ? Math.min(source.feedrate, MAX_FEEDRATE)
    : defaults.feedrate;

  let mapping: Record<string, string> = { ...defaults.mapping };
  if (isRecord(source.mapping)) {
    mapping = {};
    Object.keys(source.mapping).forEach((key) => {
      const action = source.mapping && (source.mapping as Record<string, unknown>)[key];
      if (isKeyName(key) && typeof action === 'string' && isKeypadAction(action)) {
        mapping[key] = action;
      }
    });
  }

  return {
    enabled: source.enabled === true,
    device: typeof source.device === 'string' ? source.device.trim().slice(0, 256) : '',
    port: typeof source.port === 'string' ? source.port.trim().slice(0, 256) : '',
    mode: source.mode === 'continuous' ? 'continuous' : 'step',
    steps: uniqueSteps.length > 0 ? uniqueSteps : [...defaults.steps],
    feedrate,
    mapping,
  };
};
