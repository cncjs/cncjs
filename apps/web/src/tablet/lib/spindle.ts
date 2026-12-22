import { TABLET_CONTROLLER } from './stateTone';

/** Spindle (M3/M4/M5) and coolant (M7/M8/M9) keys of the Spindle sheet; the same G-code the desktop Spindle widget sends. */
export type SpindleAction = 'cw' | 'ccw' | 'stop' | 'mist' | 'flood' | 'off';

export const SPINDLE_ACTIONS: readonly SpindleAction[] = ['cw', 'ccw', 'stop', 'mist', 'flood', 'off'];

export interface SpindleGate {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
}

/** Upper bound of the speed field; Grbl clamps to `$30` itself, this only refuses nonsense. */
export const SPEED_MAX = 1000000;
export const DEFAULT_SPINDLE_SPEED = 1000;

export type SpeedInvalid = 'empty' | 'format' | 'negative' | 'max';

/** A typed speed: a decimal comma is accepted, 0 means "no S word". */
export const validateSpeed = (text: string): { ok: true; value: number } | { ok: false; reason: SpeedInvalid } => {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') {
    return { ok: false, reason: 'empty' };
  }
  if (/^-\d*\.?\d+$/.test(trimmed)) {
    return { ok: false, reason: 'negative' };
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return { ok: false, reason: 'format' };
  }
  const value = Number(trimmed);
  return value > SPEED_MAX ? { ok: false, reason: 'max' } : { ok: true, value: Number(value.toFixed(3)) };
};

const isStart = (action: SpindleAction): boolean => action === 'cw' || action === 'ccw';

/**
 * Starting the spindle needs an Idle machine and no program. Coolant on also works in Hold (as on the desktop).
 * Stop (M5) and coolant off (M9) are allowed whenever the machine takes G-code and no program is running;
 * during a program the Feed Hold and Reset keys of the shell are the way to stop.
 */
export const canUseSpindleAction = (action: SpindleAction, gate: SpindleGate): boolean => {
  if (!gate.isOpen || gate.controllerType !== TABLET_CONTROLLER || gate.workflowState === 'running') {
    return false;
  }
  if (isStart(action)) {
    return gate.workflowState === 'idle' && gate.activeState === 'Idle';
  }
  return gate.activeState === 'Idle' || gate.activeState === 'Hold';
};

/** Only a spindle start asks first. */
export const needsSpindleConfirm = (action: SpindleAction): boolean => isStart(action);

/** The G-code line of a key: `M3 S1000`, or plain `M3` when the speed is 0 (like the desktop widget). */
export const spindleCommand = (action: SpindleAction, speed: number): string => {
  switch (action) {
    case 'cw': return speed > 0 ? `M3 S${speed}` : 'M3';
    case 'ccw': return speed > 0 ? `M4 S${speed}` : 'M4';
    case 'stop': return 'M5';
    case 'mist': return 'M7';
    case 'flood': return 'M8';
    default: return 'M9';
  }
};

export type SpindleDirection = 'cw' | 'ccw' | 'off';

export const spindleDirection = (modalSpindle: string): SpindleDirection => {
  if (modalSpindle === 'M3') {
    return 'cw';
  }
  return modalSpindle === 'M4' ? 'ccw' : 'off';
};

/** `modalCoolant` is the active coolant words joined by a space (see the sheet's machine mapping). */
export const coolantState = (modalCoolant: string): { mist: boolean; flood: boolean } => {
  const words = modalCoolant.split(/\s+/);
  return { mist: words.includes('M7'), flood: words.includes('M8') };
};

/** `$30` from the raw settings, or null while unknown. */
export const maxSpindleSpeed = (raw: Record<string, string> | undefined): number | null => {
  const value = raw && raw.$30 !== undefined ? Number.parseFloat(raw.$30) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
};
