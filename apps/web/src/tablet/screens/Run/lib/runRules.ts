import { TABLET_CONTROLLER } from '../../../lib/stateTone';

export type WorkflowState = 'idle' | 'running' | 'paused';

export interface RunInputs {
  isOpen: boolean;
  controllerType: string;
  /** Grbl active state as reported; '' before the first status report. */
  activeState: string;
  workflowState: string;
  /** A program is loaded in the sender. */
  loaded: boolean;
  /** A load is in flight (the ack of gcode:load / watchdir:load is pending). */
  loading: boolean;
}

export interface RunEnable {
  open: boolean;
  unload: boolean;
  start: boolean;
  pause: boolean;
  resume: boolean;
  stop: boolean;
  overrides: boolean;
  /** Stop needs a confirmation: only while the program is running, never while paused. */
  stopNeedsConfirm: boolean;
}

/**
 * What the job controls may do. Starting is stricter than the desktop (which only refuses Alarm): the machine
 * must report Idle, so a program never starts in Hold, Door, Home, Jog or Check. Stopping is never gated by the
 * machine state: any running or paused program can be stopped.
 */
export const runEnable = (input: RunInputs): RunEnable => {
  const connected = input.isOpen && input.controllerType === TABLET_CONTROLLER;
  const idle = input.workflowState === 'idle';
  const running = input.workflowState === 'running';
  const paused = input.workflowState === 'paused';

  return {
    open: connected && idle && !input.loading,
    unload: connected && idle && input.loaded && !input.loading,
    start: connected && idle && input.loaded && !input.loading && input.activeState === 'Idle',
    pause: connected && running,
    resume: connected && paused && input.activeState !== 'Alarm',
    stop: connected && (running || paused),
    overrides: connected,
    stopNeedsConfirm: running
  };
};

export type DisabledReason = 'offline' | 'unsupported' | 'busy' | 'noFile' | 'notIdle' | null;

/** Why Start is unavailable, as a short key the screen turns into a hint; null when nothing blocks it. */
export const startBlocker = (input: RunInputs): DisabledReason => {
  if (!input.isOpen) {
    return 'offline';
  }
  if (input.controllerType !== TABLET_CONTROLLER) {
    return 'unsupported';
  }
  if (input.workflowState !== 'idle' || input.loading) {
    return 'busy';
  }
  if (!input.loaded) {
    return 'noFile';
  }
  if (input.activeState !== 'Idle') {
    return 'notIdle';
  }
  return null;
};
