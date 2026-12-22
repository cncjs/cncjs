/**
 * What each keypad action does to a controller. Every action goes through the controller command layer
 * (`controller.command(...)`), the same entry the UIs use, so its own safety rules stay in force
 * (no raw G-code while a program runs, realtime commands always pass). This file adds the guards the
 * UIs enforce in the browser (no jog or zeroing while a job is active, no program start without a program,
 * no resume of a tool change) because a keypad has no screen that could grey the key out.
 */
import type { KeypadRefusal } from '@cncjs-next/shared/keypad';

export interface KeypadController {
  type: string;
  state?: any;
  workflow: { state: string };
  sender?: { state?: any };
  command(cmd: string, ...args: any[]): void;
  /** Like `command`, for a client: handlers that care who asked (jog sessions) get the origin. */
  clientCommand?(origin: { id: string }, cmd: string, ...args: any[]): void;
}

export type ActionResult = { ok: true } | { ok: false; code: KeypadRefusal; message: string };

const ok = (): ActionResult => ({ ok: true });
const refuse = (code: KeypadRefusal, message: string): ActionResult => ({ ok: false, code, message });

const WCS_P: Record<string, number> = {
  G54: 1, G55: 2, G56: 3, G57: 4, G58: 5, G59: 6,
};

const activeStateOf = (ctrl: KeypadController): string => String(ctrl.state?.status?.activeState ?? '');
const workflowOf = (ctrl: KeypadController): string => ctrl.workflow?.state ?? 'idle';

export const isGrbl = (ctrl: KeypadController): boolean => ctrl.type === 'Grbl';

/** Idle, or Jog (a jog is the only motion that may be followed by another one). */
const stateAllowsJog = (ctrl: KeypadController): boolean => ['Idle', 'Jog'].includes(activeStateOf(ctrl));

/** Same rule as `jog:start`: Grbl only, workflow idle, machine Idle or Jog. Returns a refusal or `null`. */
export const checkJog = (ctrl: KeypadController): ActionResult => {
  if (!isGrbl(ctrl)) {
    return refuse('unsupported', 'Jogging from the keypad needs a Grbl controller');
  }
  if (workflowOf(ctrl) !== 'idle') {
    return refuse('job-active', 'Cannot jog while a program is running or paused');
  }
  if (!stateAllowsJog(ctrl)) {
    return refuse('not-idle', `Cannot jog in state "${activeStateOf(ctrl) || 'unknown'}"`);
  }
  return ok();
};

const formatNumber = (value: number): string => Number(value.toFixed(5)).toString();

/** One cancellable Grbl jog line for a step: `$J=G91 G21 X1 F1000`. */
export const stepJogLine = (axis: 'x' | 'y' | 'z', direction: 1 | -1, stepMm: number, feedMmPerMin: number): string => (
  `$J=G91 G21 ${axis.toUpperCase()}${formatNumber(direction * stepMm)} F${formatNumber(feedMmPerMin)}`
);

/** `G10 L20 P<n> X0 Y0`; P0 means "the active coordinate system" when the WCS is unknown. */
export const zeroCommand = (ctrl: KeypadController, axes: readonly string[]): string => {
  const wcs = String(ctrl.state?.parserstate?.modal?.wcs ?? '');
  return `G10 L20 P${WCS_P[wcs] ?? 0} ${axes.map((axis) => `${axis.toUpperCase()}0`).join(' ')}`;
};

const goToZeroCommand = (ctrl: KeypadController): string => {
  const distance = String(ctrl.state?.parserstate?.modal?.distance ?? '');
  // A leftover G91 would turn "G0 X0 Y0" into a zero-length move
  return `${distance === 'G91' ? 'G90 ' : ''}G0 X0 Y0`;
};

/** A hold that waits for a tool change must be resumed on the screen, where the operator sees the prompt. */
const waitsForToolChange = (ctrl: KeypadController): boolean => {
  const sender = ctrl.sender?.state;
  return !!(sender && sender.hold && sender.holdReason && sender.holdReason.data === 'M6');
};

const requireIdleMachine = (ctrl: KeypadController): ActionResult | null => {
  const workflow = workflowOf(ctrl);
  if (workflow !== 'idle') {
    return refuse('job-active', 'Not allowed while a program is running or paused');
  }
  if (isGrbl(ctrl) && activeStateOf(ctrl) !== 'Idle') {
    return refuse('not-idle', `Not allowed in state "${activeStateOf(ctrl) || 'unknown'}"`);
  }
  return null;
};

const ZERO_AXES: Record<string, readonly string[]> = {
  'zero:x': ['x'], 'zero:y': ['y'], 'zero:z': ['z'], 'zero:xy': ['x', 'y'], 'zero:all': ['x', 'y', 'z'],
};

/**
 * Runs an action that only talks to the controller. `jog:*`, `step:*` and `mode:*` belong to the service
 * (they need its state). Returns `ok` or the refusal; a handler that fails later reports through `onError`.
 */
export const runControllerAction = (
  action: string,
  ctrl: KeypadController,
  onError: (message: string) => void,
): ActionResult => {
  const workflow = workflowOf(ctrl);

  switch (action) {
  case 'cycle:start':
    if (workflow === 'running') {
      return refuse('job-running', 'The program is already running');
    }
    if (workflow === 'paused') {
      if (waitsForToolChange(ctrl)) {
        return refuse('tool-change', 'The program waits for a tool change, resume it on the screen');
      }
      ctrl.command('gcode:resume');
    } else {
      ctrl.command('cyclestart');
    }
    return ok();

  case 'feed:hold':
    // Realtime: allowed in every state, also while a program runs
    ctrl.command(workflow === 'running' ? 'gcode:pause' : 'feedhold');
    return ok();

  case 'program:start': {
    if (workflow !== 'idle') {
      return refuse('job-active', 'A program is already running or paused');
    }
    const refusal = requireIdleMachine(ctrl);
    if (refusal) {
      return refusal;
    }
    if (!(Number(ctrl.sender?.state?.total) > 0)) {
      return refuse('no-program', 'No G-code program is loaded');
    }
    ctrl.command('gcode:start');
    return ok();
  }

  case 'program:stop':
    ctrl.command('gcode:stop', { force: true });
    return ok();

  case 'reset':
    ctrl.command('reset');
    return ok();

  case 'homing': {
    if (workflow !== 'idle') {
      return refuse('job-active', 'Cannot home while a program is running or paused');
    }
    // Homing is the way out of an Alarm, so Alarm is allowed here
    if (isGrbl(ctrl) && !['Idle', 'Alarm'].includes(activeStateOf(ctrl))) {
      return refuse('not-idle', `Cannot home in state "${activeStateOf(ctrl) || 'unknown'}"`);
    }
    ctrl.command('homing');
    return ok();
  }

  case 'unlock':
    if (workflow === 'running') {
      return refuse('job-running', 'Cannot unlock while a program is running');
    }
    ctrl.command('unlock');
    return ok();

  case 'zero:x': case 'zero:y': case 'zero:z': case 'zero:xy': case 'zero:all': {
    const refusal = requireIdleMachine(ctrl);
    if (refusal) {
      return refusal;
    }
    ctrl.command('gcode', zeroCommand(ctrl, ZERO_AXES[action]));
    return ok();
  }

  case 'goto:xy': {
    const refusal = requireIdleMachine(ctrl);
    if (refusal) {
      return refusal;
    }
    ctrl.command('gcode', goToZeroCommand(ctrl));
    return ok();
  }

  default:
    if (action.startsWith('macro:')) {
      if (workflow === 'running') {
        return refuse('job-running', 'Cannot run a macro while a program is running');
      }
      // Macros are G-code, so they follow the zeroing rules: a paused program or a moving machine refuses them
      const refusal = requireIdleMachine(ctrl);
      if (refusal) {
        return refusal;
      }
      ctrl.command('macro:run', action.slice('macro:'.length), {}, (err?: { message?: string } | null) => {
        if (err) {
          onError(err.message || 'The macro failed');
        }
      });
      return ok();
    }
    return refuse('error', `Unknown action "${action}"`);
  }
};
