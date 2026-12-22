import { reuse } from './equal';
import type {
  MachineSettings,
  MachineStatus,
  Modal,
  Overrides,
  Position,
} from './types';

/**
 * Raw payloads exactly as the server's GrblRunner emits them
 * (`controller:state` / `controller:settings`, second argument).
 * Coordinates are strings; the server already derives `wpos` from `mpos - wco`
 * (or vice versa) and caches `wco` across reports.
 */
export interface GrblRawAxes {
  x?: string;
  y?: string;
  z?: string;
  a?: string;
  b?: string;
  c?: string;
}

export interface GrblRawStatus {
  activeState?: string;
  subState?: number;
  mpos?: GrblRawAxes;
  wpos?: GrblRawAxes;
  wco?: GrblRawAxes;
  buf?: { planner?: number; rx?: number };
  ln?: number;
  feedrate?: number;
  spindle?: number;
  pinState?: string;
  accessoryState?: string;
  /** [feed, rapid, spindle] in percent */
  ov?: number[];
}

export interface GrblRawParserState {
  modal?: {
    motion?: string;
    wcs?: string;
    plane?: string;
    units?: string;
    distance?: string;
    feedrate?: string;
    program?: string;
    spindle?: string;
    coolant?: string | string[];
  };
  tool?: string;
  feedrate?: string;
  spindle?: string;
}

export interface GrblRawState {
  status?: GrblRawStatus;
  parserstate?: GrblRawParserState;
}

export interface GrblRawSettings {
  version?: string;
  parameters?: Record<string, string>;
  settings?: Record<string, string>;
}

export interface NormalizedGrbl {
  status: MachineStatus;
  modal: Modal;
}

const MM_PER_INCH = 25.4;
const AXES = ['x', 'y', 'z', 'a', 'b', 'c'] as const;
const OPTIONAL_AXES = ['a', 'b', 'c'] as const;

const ZERO_POSITION: Position = { x: 0, y: 0, z: 0 };

// 5 decimals keeps inch -> mm conversions free of float noise (Grbl reports at most 4 decimals of an inch).
const round = (value: number): number => Math.round(value * 1e5) / 1e5;

const toNumber = (value: unknown, fallback = 0): number => {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(n) ? n : fallback;
};

const toPosition = (axes: GrblRawAxes | undefined, factor: number): Position | null => {
  if (!axes) {
    return null;
  }
  const position: Position = { x: 0, y: 0, z: 0 };
  AXES.forEach((axis) => {
    const raw = axes[axis];
    if (raw !== undefined && raw !== '') {
      position[axis] = round(toNumber(raw) * factor);
    }
  });
  return position;
};

const combine = (a: Position, b: Position, sign: 1 | -1): Position => {
  const result: Position = {
    x: round(a.x + sign * b.x),
    y: round(a.y + sign * b.y),
    z: round(a.z + sign * b.z),
  };
  OPTIONAL_AXES.forEach((axis) => {
    const value = a[axis];
    if (value !== undefined) {
      result[axis] = round(value + sign * (b[axis] ?? 0));
    }
  });
  return result;
};

const toOverrides = (ov: number[] | undefined): Overrides | null => {
  if (!Array.isArray(ov) || ov.length < 3) {
    return null;
  }
  return { feed: ov[0], rapid: ov[1], spindle: ov[2] };
};

const splitChars = (value: string | undefined): string[] => (value ? value.split('') : []);

const toCoolant = (coolant: string | string[] | undefined): string[] => {
  const words = Array.isArray(coolant) ? coolant : [coolant];
  return words.filter((word): word is string => !!word && word !== 'M9');
};

/** `$n=value` pairs -> typed settings. */
export const normalizeGrblSettings = (raw: GrblRawSettings | null | undefined): MachineSettings => {
  const values = { ...raw?.settings };
  const number = (name: string): number | null => {
    const n = name in values ? Number.parseFloat(values[name]) : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const flag = (name: string): boolean => (number(name) ?? 0) > 0;
  return {
    reportInches: flag('$13'),
    homingEnabled: flag('$22'),
    softLimits: flag('$20'),
    laserMode: flag('$32'),
    maxTravel: { x: number('$130'), y: number('$131'), z: number('$132') },
    raw: values,
  };
};

/**
 * Normalizes a raw Grbl `controller:state` payload.
 *
 * - Positions and feed rate are converted to mm using `$13` (reportInches).
 * - `workCoordinateOffset` is taken from the report when present, otherwise from `prev`
 *   (Grbl sends WCO only every N reports); with neither it falls back to `mpos - wpos`.
 * - Unchanged sub-objects keep the reference they had in `prev` so selectors can bail out cheaply.
 */
export const normalizeGrblState = (
  raw: GrblRawState | null | undefined,
  settings: MachineSettings | null | undefined,
  prev?: { status?: MachineStatus | null; modal?: Modal | null } | null,
): NormalizedGrbl => {
  const rawStatus = raw?.status ?? {};
  const rawParser = raw?.parserstate ?? {};
  const factor = settings?.reportInches ? MM_PER_INCH : 1;
  const prevStatus = prev?.status ?? null;

  let machinePosition = toPosition(rawStatus.mpos, factor);
  let workPosition = toPosition(rawStatus.wpos, factor);
  let workCoordinateOffset = toPosition(rawStatus.wco, factor);

  if (!workCoordinateOffset) {
    if (prevStatus) {
      workCoordinateOffset = prevStatus.workCoordinateOffset;
    } else if (machinePosition && workPosition) {
      workCoordinateOffset = combine(machinePosition, workPosition, -1);
    } else {
      workCoordinateOffset = ZERO_POSITION;
    }
  }
  if (!machinePosition) {
    machinePosition = workPosition
      ? combine(workPosition, workCoordinateOffset, 1)
      : prevStatus?.machinePosition ?? ZERO_POSITION;
  }
  if (!workPosition) {
    workPosition = combine(machinePosition, workCoordinateOffset, -1);
  }

  const { buf } = rawStatus;
  const hasBuffer = !!buf && (buf.planner !== undefined || buf.rx !== undefined);
  const status: MachineStatus = {
    activeState: rawStatus.activeState ?? '',
    subState: toNumber(rawStatus.subState),
    machinePosition,
    workPosition,
    workCoordinateOffset,
    feedrate: round(toNumber(rawStatus.feedrate) * factor),
    spindleSpeed: toNumber(rawStatus.spindle),
    overrides: toOverrides(rawStatus.ov),
    buffer: hasBuffer ? { planner: buf?.planner ?? null, rx: buf?.rx ?? null } : null,
    pins: splitChars(rawStatus.pinState),
    accessories: splitChars(rawStatus.accessoryState),
    line: typeof rawStatus.ln === 'number' ? rawStatus.ln : null,
  };

  const rawModal = rawParser.modal ?? {};
  const modal: Modal = {
    motion: rawModal.motion ?? 'G0',
    wcs: rawModal.wcs ?? 'G54',
    plane: rawModal.plane ?? 'G17',
    units: rawModal.units === 'G20' ? 'in' : 'mm',
    distance: rawModal.distance ?? 'G90',
    feedrateMode: rawModal.feedrate ?? 'G94',
    spindle: rawModal.spindle ?? 'M5',
    coolant: toCoolant(rawModal.coolant),
    program: rawModal.program ?? 'M0',
    tool: Math.trunc(toNumber(rawParser.tool)),
  };

  if (!prevStatus) {
    return { status, modal: prev?.modal ? reuse(prev.modal, modal) : modal };
  }
  const stableStatus: MachineStatus = {
    ...status,
    machinePosition: reuse(prevStatus.machinePosition, status.machinePosition),
    workPosition: reuse(prevStatus.workPosition, status.workPosition),
    workCoordinateOffset: reuse(prevStatus.workCoordinateOffset, status.workCoordinateOffset),
    overrides: reuse(prevStatus.overrides, status.overrides),
    buffer: reuse(prevStatus.buffer, status.buffer),
    pins: reuse(prevStatus.pins, status.pins),
    accessories: reuse(prevStatus.accessories, status.accessories),
  };
  return {
    status: reuse(prevStatus, stableStatus),
    modal: prev?.modal ? reuse(prev.modal, modal) : modal,
  };
};
