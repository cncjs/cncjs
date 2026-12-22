/**
 * Pure rules of the Grbl setting editor (Settings screen): input kinds, validation, axis masks, the `$N=value`
 * command, when editing is allowed, which changes need an extra confirmation and how Grbl's errors read. No React here.
 */
import { TABLET_CONTROLLER } from '../../lib/stateTone';
import {
  DANGER_RULES, VALUE_LIMITS, type DangerRule, type Lang, type SettingDef,
} from './grblSettings';

export type EditKind = 'bool' | 'mask' | 'number' | 'bits' | 'text';

/** Unknown settings have no type: free text that must still be a Grbl number. */
export const editKindOf = (def: SettingDef | null): EditKind => (def ? def.kind : 'text');

// ---- numbers ------------------------------------------------------------------------------------------------

/** Grbl reads plain decimals: `250`, `0.05`, `.5`. No exponent, no thousands separator. */
const GRBL_NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;
const MAX_TEXT_LENGTH = 12;

/** Trims and turns the decimal comma of an Android keypad into a dot. */
export const normalizeNumberText = (text: string): string => text.trim().replace(',', '.');

export type Invalid = 'empty' | 'format' | 'negative' | 'integer' | 'min' | 'max' | 'positive';

export type Validation =
  | { ok: true; value: string; number: number }
  | { ok: false; reason: Invalid; limit?: number };

export const validateValue = (id: number, text: string): Validation => {
  const value = normalizeNumberText(text);
  if (value === '') {
    return { ok: false, reason: 'empty' };
  }
  if (value.length > MAX_TEXT_LENGTH || !GRBL_NUMBER.test(value)) {
    return { ok: false, reason: 'format' };
  }
  const number = Number(value);
  const limits = VALUE_LIMITS[id];
  if (!limits) {
    return { ok: true, value, number };
  }
  if (number < 0) {
    return { ok: false, reason: 'negative' };
  }
  if (limits.integer && !Number.isInteger(number)) {
    return { ok: false, reason: 'integer' };
  }
  if (limits.positive && number <= 0) {
    return { ok: false, reason: 'positive' };
  }
  if (limits.min !== undefined && number < limits.min) {
    return { ok: false, reason: 'min', limit: limits.min };
  }
  if (limits.max !== undefined && number > limits.max) {
    return { ok: false, reason: 'max', limit: limits.max };
  }
  return { ok: true, value, number };
};

/** True when the typed value is the value the machine already has (`250` equals `250.000`). */
export const isUnchanged = (current: string, next: string): boolean => {
  const a = Number(current);
  const b = Number(normalizeNumberText(next));
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
};

// ---- axis masks ---------------------------------------------------------------------------------------------

export const MASK_AXES = [
  { axis: 'X', bit: 1 },
  { axis: 'Y', bit: 2 },
  { axis: 'Z', bit: 4 },
] as const;

export const axesToMask = (axes: { X: boolean; Y: boolean; Z: boolean }): number => (
  MASK_AXES.reduce((mask, { axis, bit }) => (axes[axis] ? mask | bit : mask), 0)
);

export const maskToAxes = (mask: number): { X: boolean; Y: boolean; Z: boolean } => ({
  X: (mask & 1) !== 0, Y: (mask & 2) !== 0, Z: (mask & 4) !== 0,
});

/** The mask of a stored value; 0 when it is not a number. */
export const maskOf = (value: string): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n & 7 : 0;
};

// ---- command ------------------------------------------------------------------------------------------------

/** The line sent to Grbl; the value must come from `validateValue`. */
export const buildSetCommand = (id: number, value: string): string => `$${id}=${value}`;

// ---- when editing is allowed --------------------------------------------------------------------------------

export interface EditGate {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
}

export type EditBlock = 'closed' | 'controller' | 'program' | 'state';

/** Grbl takes `$N=` while Idle and in Alarm. Never while a program runs or is paused, nor while the machine moves, holds or jogs. */
export const EDIT_STATES: readonly string[] = ['Idle', 'Alarm'];

/** Null when editing is allowed, else the reason. */
export const editBlock = (gate: EditGate): EditBlock | null => {
  if (!gate.isOpen) {
    return 'closed';
  }
  if (gate.controllerType !== TABLET_CONTROLLER) {
    return 'controller';
  }
  if (gate.workflowState !== 'idle') {
    return 'program';
  }
  return EDIT_STATES.includes(gate.activeState) ? null : 'state';
};

// ---- danger -------------------------------------------------------------------------------------------------

/** All rules that apply to this change (a hint and a confirmation can both apply). */
export const dangerFor = (id: number, next: number | null): DangerRule[] => DANGER_RULES.filter((rule) => {
  if (rule.id !== id) {
    return false;
  }
  if (rule.when === 'any' || next === null) {
    return true;
  }
  return rule.when === 'off' ? next === 0 : next !== 0;
});

export const needsConfirm = (rules: readonly DangerRule[]): boolean => rules.some((rule) => rule.level === 'confirm');

// ---- Grbl answers -------------------------------------------------------------------------------------------

const ERRORS: Readonly<Record<number, Record<Lang, string>>> = {
  1: { en: 'Expected command letter', de: 'Befehlsbuchstabe erwartet' },
  2: { en: 'Bad number format', de: 'Ungültiges Zahlenformat' },
  3: { en: 'Invalid statement (unknown setting)', de: 'Ungültige Anweisung (unbekannte Einstellung)' },
  4: { en: 'Value is negative', de: 'Wert ist negativ' },
  5: { en: 'Setting disabled', de: 'Einstellung abgeschaltet' },
  6: { en: 'Value is below 3 µs', de: 'Wert liegt unter 3 µs' },
  7: { en: 'EEPROM read failed, defaults in use', de: 'EEPROM-Lesefehler, Standardwerte aktiv' },
  8: { en: 'Not idle', de: 'Maschine ist nicht bereit' },
  9: { en: 'Locked by alarm or jog state', de: 'Durch Alarm oder Jog gesperrt' },
  10: { en: 'Soft limits need homing', de: 'Software-Endlagen brauchen eine Referenzfahrt' },
  11: { en: 'Line overflow', de: 'Zeile zu lang' },
  12: { en: 'Step rate above 30 kHz', de: 'Schrittrate über 30 kHz' },
  13: { en: 'Check door', de: 'Tür prüfen' },
  14: { en: 'Line length exceeded', de: 'Zeilenlänge überschritten' },
  15: { en: 'Travel exceeded', de: 'Verfahrweg überschritten' },
  16: { en: 'Invalid jog command', de: 'Ungültiger Jog-Befehl' },
  17: { en: 'Laser mode needs PWM output', de: 'Lasermodus braucht PWM-Ausgang' },
  20: { en: 'Unsupported command', de: 'Befehl nicht unterstützt' },
};

/** `error:5` -> `error:5: Setting disabled` in the language; unknown codes keep the code. Null when the line is no error. */
export const describeGrblError = (line: string, lang: Lang): string | null => {
  const match = /^error:\s*(\d+)/i.exec(line.trim());
  if (!match) {
    return null;
  }
  const code = Number(match[1]);
  const known = ERRORS[code];
  return known ? `error:${code} (${known[lang]})` : `error:${code}`;
};

export type SetResult =
  | { ok: true }
  | { ok: false; line: string }
  | { ok: false; timeout: true };

/**
 * Reads Grbl's answer to one command out of the received lines: the first `ok` or `error:N`.
 * Everything else (status reports, messages) is skipped. Returns null while no answer has come.
 */
export const answerOf = (line: string): SetResult | null => {
  const text = line.trim();
  if (/^ok$/i.test(text)) {
    return { ok: true };
  }
  return /^error:\s*\d+/i.test(text) ? { ok: false, line: text } : null;
};
