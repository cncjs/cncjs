/**
 * Pure logic of the Jog screen: command builders, presets, soft-limit clamping, enable rules and
 * the per-device preferences. No React and no socket here, so all of it is unit tested.
 *
 * Units: the machine-state store is mm and mm/min. The user-visible units follow the parser mode
 * (`modal.units`); jog commands carry their own G20/G21 word so the parser state is never touched.
 */
import { jogRoom } from '@cncjs-next/shared/machine';
import type { JogStartParams } from '@cncjs-next/shared/protocol';
import { readItem, writeItem, type KeyValueStorage } from '../../lib/storage';
import { TABLET_CONTROLLER } from '../../lib/stateTone';

export const MM_PER_INCH = 25.4;

export type Units = 'mm' | 'in';
export type JogAxis = 'x' | 'y' | 'z';
export type Direction = 1 | -1;
export type JogMode = 'step' | 'continuous';
export type PrimaryPosition = 'work' | 'machine';

export const STEP_PRESETS: Record<Units, readonly number[]> = {
  mm: [0.01, 0.1, 1, 10, 100],
  in: [0.001, 0.01, 0.1, 1, 4],
};

/** Feed presets in the displayed unit (mm/min or in/min). */
export const FEED_PRESETS: Record<Units, readonly number[]> = {
  mm: [100, 500, 1000, 2000, 3000],
  in: [5, 20, 50, 100, 120],
};

export const DEFAULT_STEP: Record<Units, number> = { mm: 1, in: 0.1 };
export const DEFAULT_FEED: Record<Units, number> = { mm: 1000, in: 50 };

/**
 * Continuous jog (hold-to-jog) runs on the server's dead-man switch: `jog:start` makes the server STREAM short `$J=`
 * segments (never far ahead of the machine, inside the travel), the hold repeat tick sends a `jog:heartbeat` every
 * CONTINUOUS_REPEAT_MS, and the server ends the jog when the heartbeat is silent for 300 ms or the socket drops.
 * The client keeps a second line of defence: a tick that arrives more than WATCHDOG_MS late (throttled tab) ends the
 * jog at once and stops the heartbeat. There is no travel cap and nothing to chain.
 */
export const CONTINUOUS_REPEAT_MS = 100;
export const WATCHDOG_MS = 4 * CONTINUOUS_REPEAT_MS;
/** Distance kept away from a soft limit so floating point noise never trips Grbl's error:15 (mm). */
export const SOFT_LIMIT_MARGIN_MM = 0.1;
/** Segments shorter than this are not worth sending (mm). */
export const MIN_MOVE_MM = 0.001;

export const toMm = (value: number, units: Units): number => (units === 'in' ? value * MM_PER_INCH : value);
export const fromMm = (value: number, units: Units): number => (units === 'in' ? value / MM_PER_INCH : value);

/** Shortest decimal text without exponent: 1 -> "1", 0.010 -> "0.01", 1.23456789 -> "1.23457". */
export const formatWord = (value: number): string => {
  const text = Number(value.toFixed(5)).toString();
  return text === '-0' ? '0' : text;
};

export interface JogLineInput {
  axis: JogAxis;
  direction: Direction;
  /** Absolute distance in `units`. */
  distance: number;
  /** Feed in `units` per minute. */
  feed: number;
  units: Units;
}

const AXIS_WORD: Record<JogAxis, string> = { x: 'X', y: 'Y', z: 'Z' };

/** `$J=G91 G21 X1 F1000`. Jogging never changes the parser state (docs/tablet-ui.md rule 6). */
export const buildJogLine = ({
  axis, direction, distance, feed, units,
}: JogLineInput): string => {
  const signed = direction === -1 ? -Math.abs(distance) : Math.abs(distance);
  return `$J=G91 ${units === 'in' ? 'G20' : 'G21'} ${AXIS_WORD[axis]}${formatWord(signed)} F${formatWord(feed)}`;
};

/** Pure snap of a stored value to a preset list: unknown values fall back to the default. */
export const pickPreset = (presets: readonly number[], value: unknown, fallback: number): number => (
  typeof value === 'number' && presets.includes(value) ? value : fallback
);

export interface TravelLimits {
  softLimits: boolean;
  /** `$22`: with homing on the travel `$13x` is a real envelope even when soft limits are off. */
  homingEnabled?: boolean;
  maxTravel: { x: number | null; y: number | null; z: number | null } | null;
  /** Machine position in mm. */
  machinePosition: { x: number; y: number; z: number } | null;
}

/**
 * Room left in `direction` (mm) before the end of the travel. Machine space is negative ([-travel, 0], stock
 * Grbl) or positive ([0, travel], other firmware); the shared envelope reads the sign from the machine position
 * (`jogRoom`, the same rule the server applies). Infinity when there is no envelope (no homing, no soft limits)
 * or no position; the server still clamps every jog line.
 */
export const remainingTravel = (axis: JogAxis, direction: Direction, limits: TravelLimits): number => {
  const travel = limits.maxTravel ? limits.maxTravel[axis] : null;
  if (!limits.machinePosition) {
    return Infinity;
  }
  const position = limits.machinePosition[axis];
  return jogRoom({
    positionMm: Number.isFinite(position) ? position : null,
    travelMm: travel,
    envelopeDefined: limits.softLimits || limits.homingEnabled === true,
  }, direction);
};

/** Clamps a requested distance (mm) to the room left; null when there is nothing worth moving. */
export const clampDistance = (
  axis: JogAxis, direction: Direction, requestedMm: number, limits: TravelLimits,
): number | null => {
  const distance = Math.min(Math.abs(requestedMm), remainingTravel(axis, direction, limits));
  return distance >= MIN_MOVE_MM ? distance : null;
};

export interface StepJogInput extends JogLineInput { limits: TravelLimits }

/** The `$J=` line of one step jog, clamped to the soft limits; null when the axis is at its limit. */
export const buildStepJog = (input: StepJogInput): string | null => {
  const clampedMm = clampDistance(input.axis, input.direction, toMm(input.distance, input.units), input.limits);
  if (clampedMm === null) {
    return null;
  }
  return buildJogLine({ ...input, distance: fromMm(clampedMm, input.units) });
};

export interface ContinuousJogInput {
  axis: JogAxis;
  direction: Direction;
  /** Feed in `units` per minute. */
  feed: number;
  units: Units;
  limits: TravelLimits;
}

/**
 * The `jog:start` payload of a hold; null when the axis cannot move further in that direction (the server clamps
 * the distance to the soft limits itself, this only avoids a request that would be refused).
 */
export const buildContinuousStart = (input: ContinuousJogInput): JogStartParams | null => {
  if (clampDistance(input.axis, input.direction, MIN_MOVE_MM * 2, input.limits) === null) {
    return null;
  }
  return { axes: { [input.axis]: input.direction }, feedrate: input.feed, units: input.units };
};

// ---- enable rules -------------------------------------------------------------------------

export type DisabledReason = 'offline' | 'unsupported' | 'alarm' | 'running' | 'state' | 'unknown';

export interface MachineGate {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  /** `idle | running | paused` */
  workflowState: string;
}

export interface Availability {
  /** Jog moves: Idle or Jog, workflow idle. */
  canJog: boolean;
  /** Zero, go to zero, home: Idle only (a jog still in progress must finish or be cancelled first). */
  canAct: boolean;
  reason: DisabledReason | null;
}

/**
 * Motion controls are enabled only for a connected Grbl that is Idle (or Jog, for jogging itself) while no
 * program is running. Unknown or empty state means not allowed. Extends `isJogAllowed` with the workflow check.
 */
export const getAvailability = (gate: MachineGate): Availability => {
  const off = (reason: DisabledReason): Availability => ({ canJog: false, canAct: false, reason });
  if (!gate.isOpen) {
    return off('offline');
  }
  if (gate.controllerType !== TABLET_CONTROLLER) {
    return off('unsupported');
  }
  if (gate.workflowState !== 'idle') {
    return off('running');
  }
  switch (gate.activeState) {
  case 'Idle':
    return { canJog: true, canAct: true, reason: null };
  case 'Jog':
    return { canJog: true, canAct: false, reason: null };
  case 'Alarm':
    return off('alarm');
  case 'Run':
    return off('running');
  case '':
    return off('unknown');
  default:
    return off('state');
  }
};

// ---- zeroing and go to zero ---------------------------------------------------------------

const WCS_P: Record<string, number> = {
  G54: 1, G55: 2, G56: 3, G57: 4, G58: 5, G59: 6,
};

/** P number of a G10 L20 for the active WCS; P0 means "the current coordinate system" in Grbl. */
export const wcsPNumber = (wcs: string): number => WCS_P[wcs] ?? 0;

export type DroAxis = JogAxis | 'a';

/** Same command the desktop Axes widget sends: `G10 L20 P<n> X0`. Several axes: `X0 Y0 Z0`. */
export const buildZeroCommand = (wcs: string, axes: readonly DroAxis[]): string => (
  `G10 L20 P${wcsPNumber(wcs)} ${axes.map((axis) => `${axis.toUpperCase()}0`).join(' ')}`
);

/**
 * `G0 X0` in work coordinates. A leftover G91 would turn it into a zero-length move, so absolute mode is
 * asserted only in that case; the usual G90 state is left alone.
 */
export const buildGoToZeroCommand = (axis: DroAxis, distanceMode: string): string => (
  `${distanceMode === 'G91' ? 'G90 ' : ''}G0 ${axis.toUpperCase()}0`
);

// ---- per-device preferences ---------------------------------------------------------------

export const PREFS_KEY = 'cncjs.tablet.jog';

export interface JogPrefs {
  mode: JogMode;
  primary: PrimaryPosition;
  step: Record<Units, number>;
  feed: Record<Units, number>;
}

/** The editable lists and default selections (Settings screen, `lib/prefs.ts`); the built-in ones when omitted. */
export interface JogPresetSource {
  stepPresets: Record<Units, readonly number[]>;
  feedPresets: Record<Units, readonly number[]>;
  defaultStep: Record<Units, number>;
  defaultFeed: Record<Units, number>;
}

const BUILT_IN_PRESETS: JogPresetSource = {
  stepPresets: STEP_PRESETS, feedPresets: FEED_PRESETS, defaultStep: DEFAULT_STEP, defaultFeed: DEFAULT_FEED,
};

export const defaultPrefs = (source: JogPresetSource = BUILT_IN_PRESETS): JogPrefs => ({
  mode: 'step',
  primary: 'work',
  step: { ...source.defaultStep },
  feed: { ...source.defaultFeed },
});

/**
 * The step/feed to show: the stored selection while it is still in the (possibly edited) list, else the default
 * selection, else the nearest preset.
 */
export const selectedPreset = (presets: readonly number[], stored: number, fallback: number): number => (
  presets.includes(stored) ? stored : (presets.includes(fallback) ? fallback : (presets[0] ?? fallback))
);

/** Reads the stored preferences; anything unknown or corrupt falls back to the defaults. */
export const loadPrefs = (storage: KeyValueStorage | null, source: JogPresetSource = BUILT_IN_PRESETS): JogPrefs => {
  const prefs = defaultPrefs(source);
  const raw = readItem(storage, PREFS_KEY);
  if (!raw) {
    return prefs;
  }
  try {
    const data = JSON.parse(raw) as Partial<{
      mode: unknown; primary: unknown; step: Record<string, unknown>; feed: Record<string, unknown>;
    }>;
    if (data.mode === 'step' || data.mode === 'continuous') {
      prefs.mode = data.mode;
    }
    if (data.primary === 'work' || data.primary === 'machine') {
      prefs.primary = data.primary;
    }
    (['mm', 'in'] as const).forEach((units) => {
      prefs.step[units] = pickPreset(source.stepPresets[units], data.step && data.step[units], source.defaultStep[units]);
      prefs.feed[units] = pickPreset(source.feedPresets[units], data.feed && data.feed[units], source.defaultFeed[units]);
    });
  } catch {
    return defaultPrefs(source);
  }
  return prefs;
};

export const savePrefs = (storage: KeyValueStorage | null, prefs: JogPrefs): void => {
  writeItem(storage, PREFS_KEY, JSON.stringify(prefs));
};
