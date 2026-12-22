/** Pure helpers for the key assignment table (action <-> key); the server stores key -> action. */
import { KEYPAD_FIXED_ACTIONS, MAX_FEEDRATE, MAX_STEPS } from '@cncjs-next/shared/keypad';

/** The rows of the assignment table, in display order. */
export const ACTION_ROWS = [
  'jog:x+', 'jog:x-', 'jog:y+', 'jog:y-', 'jog:z+', 'jog:z-',
  'step:next', 'step:prev', 'mode:toggle',
  'cycle:start', 'feed:hold', 'program:start', 'program:stop', 'reset',
  'homing', 'unlock',
  'zero:x', 'zero:y', 'zero:z', 'zero:xy', 'zero:all', 'goto:xy',
] as const satisfies ReadonlyArray<typeof KEYPAD_FIXED_ACTIONS[number]>;

export type Mapping = Record<string, string>;

export const keysForAction = (mapping: Mapping, action: string): string[] => (
  Object.keys(mapping).filter((key) => mapping[key] === action).sort()
);

/** The action now runs on `key` only; whatever `key` did before is unassigned (one key, one action). */
export const assignKey = (mapping: Mapping, action: string, key: string): Mapping => {
  const next: Mapping = {};
  Object.keys(mapping).forEach((existing) => {
    if (mapping[existing] !== action && existing !== key) {
      next[existing] = mapping[existing];
    }
  });
  next[key] = action;
  return next;
};

export const clearAction = (mapping: Mapping, action: string): Mapping => {
  const next: Mapping = {};
  Object.keys(mapping).forEach((key) => {
    if (mapping[key] !== action) {
      next[key] = mapping[key];
    }
  });
  return next;
};

/** Actions of the mapping that are not table rows: `macro:<id>` entries (and unknown ones kept as they are). */
export const extraActions = (mapping: Mapping): string[] => {
  const known = new Set<string>(ACTION_ROWS);
  return Array.from(new Set(Object.values(mapping).filter((action) => !known.has(action)))).sort();
};

export type StepsParse = { ok: true; values: number[] } | { ok: false };

/** "0.01, 0.1; 1 10" -> [0.01, 0.1, 1, 10]. Accepts a decimal comma only between spaces, so "0,1" is the number 0.1. */
export const parseSteps = (text: string): StepsParse => {
  const parts = text.trim().split(/\s*[;\s]\s*|\s*,\s+/).filter(Boolean);
  const values = parts.map((part) => Number(part.replace(',', '.')));
  const valid = values.length >= 1
    && values.length <= MAX_STEPS
    && values.every((value) => Number.isFinite(value) && value > 0 && value <= 1000)
    && new Set(values).size === values.length;
  return valid ? { ok: true, values } : { ok: false };
};

export const formatSteps = (values: readonly number[]): string => values.map((value) => String(value)).join(', ');

export const parseFeedrate = (text: string): number | null => {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value >= 1 && value <= MAX_FEEDRATE ? value : null;
};
