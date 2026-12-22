/**
 * Pure logic of the Z probe sheet on the Jog screen: input validation, unit conversion and the G-code lines.
 * The G-code itself comes from the desktop Probe widget (`widgets/Probe/probeCommands`), so both UIs send the same lines.
 * No React and no socket here, so it is unit tested.
 */
import { buildProbeCommands } from 'app/widgets/Probe/probeCommands';
import {
  PROBE_LIMITS, parseNumberInput,
  type ProbeCommand, type ProbePrefs,
} from '../../lib/prefs';
import {
  fromMm, getAvailability, toMm, type MachineGate, type Units,
} from './jogLogic';

export type ProbeField = 'plateHeight' | 'depth' | 'feed' | 'retraction';
export const PROBE_FIELDS: readonly ProbeField[] = ['depth', 'feed', 'plateHeight', 'retraction'];

export type ProbeFieldError = 'number' | 'min' | 'max' | 'positive';

/** Four decimals, like the desktop widget (0.0001 in is the finest Grbl resolution that matters). */
const round = (value: number): number => Number(value.toFixed(4));

/** A stored mm value as the text of an input in `units`. */
export const toFieldText = (valueMm: number, units: Units): string => String(round(fromMm(valueMm, units)));

export interface ProbeValues {
  /** In the units of the parser (what the G-code carries). */
  display: Record<ProbeField, number>;
  /** In mm (mm/min), as stored in the prefs. */
  mm: Record<ProbeField, number>;
}

export type ProbeValidation =
  | { ok: true; values: ProbeValues }
  | { ok: false; errors: Partial<Record<ProbeField, ProbeFieldError>> };

/** Depth and feed must be above 0 (a zero feed is Grbl error 22), plate thickness and retraction may be 0. */
const MUST_BE_POSITIVE: readonly ProbeField[] = ['depth', 'feed'];

/** Checks the four typed values (decimal comma accepted) against the limits, which are given in mm. */
export const validateProbeInput = (texts: Record<ProbeField, string>, units: Units): ProbeValidation => {
  const errors: Partial<Record<ProbeField, ProbeFieldError>> = {};
  const display = {} as Record<ProbeField, number>;
  const mm = {} as Record<ProbeField, number>;
  PROBE_FIELDS.forEach((field) => {
    const typed = parseNumberInput(texts[field]);
    if (Number.isNaN(typed)) {
      errors[field] = 'number';
      return;
    }
    const valueMm = round(toMm(typed, units));
    const { min, max } = PROBE_LIMITS[field];
    if (MUST_BE_POSITIVE.includes(field) && valueMm <= 0) {
      errors[field] = 'positive';
    } else if (valueMm < min) {
      errors[field] = 'min';
    } else if (valueMm > max) {
      errors[field] = 'max';
    } else {
      display[field] = round(typed);
      mm[field] = valueMm;
    }
  });
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, values: { display, mm } };
};

/** The prefs to store for valid values. */
export const toProbePrefs = (command: ProbeCommand, values: ProbeValues): ProbePrefs => ({
  command,
  plateHeight: values.mm.plateHeight,
  depth: values.mm.depth,
  feed: values.mm.feed,
  retraction: values.mm.retraction,
});

/** The G-code lines of a Z probe that sets the Z zero of the work coordinate system (no tool length offset). */
export const buildProbeLines = (command: ProbeCommand, display: ProbeValues['display'], wcs: string): string[] => (
  buildProbeCommands({
    probeAxis: 'Z',
    probeCommand: command,
    useTLO: false,
    probeDepth: display.depth,
    probeFeedrate: display.feed,
    touchPlateHeight: display.plateHeight,
    retractionDistance: display.retraction,
    // An unknown coordinate system means the active one (P0), like the desktop widget's default
    wcs: wcs || 'G54',
  }) as string[]
);

/** Probing moves the machine: connected Grbl, Idle, no program running. Same gate as zeroing. */
export const canProbe = (gate: MachineGate): boolean => getAvailability(gate).canAct;

export type ProbeEvent =
  | { kind: 'result'; contact: boolean; z: number }
  | { kind: 'alarm'; code: number };

const PRB = /^\[PRB:[-\d.]+,[-\d.]+,([-\d.]+):([01])\]/;
const ALARM = /^ALARM:(\d+)/;

/** Reads one controller line: the `[PRB:x,y,z:1]` report of a probe move or an `ALARM:n`; everything else is null. */
export const parseProbeLine = (line: string): ProbeEvent | null => {
  const text = line.trim();
  const prb = PRB.exec(text);
  if (prb) {
    return { kind: 'result', contact: prb[2] === '1', z: Number(prb[1]) };
  }
  const alarm = ALARM.exec(text);
  return alarm ? { kind: 'alarm', code: Number(alarm[1]) } : null;
};
