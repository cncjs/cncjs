import { isJogAllowed } from '../../lib/stateTone';

export interface QuickCommand {
  id: string;
  /** The line sent to the controller. */
  command: string;
  /** Short explanation shown under the command (translated by the screen). */
  hint: 'unlock' | 'home' | 'status' | 'settings' | 'offsets' | 'parser' | 'build' | 'origin';
  /** Realtime commands pass the server guard while a program runs. */
  realtimeSafe?: boolean;
  /** Needs a confirmation before it is sent. */
  confirm?: boolean;
  /** Only offered when `$22` homing is enabled. */
  needsHoming?: boolean;
  /** Moves the machine: only while Idle/Jog, like the jog controls. */
  motion?: boolean;
}

export const QUICK_COMMANDS: ReadonlyArray<QuickCommand> = [
  { id: 'unlock', command: '$X', hint: 'unlock' },
  { id: 'home', command: '$H', hint: 'home', needsHoming: true },
  { id: 'status', command: '?', hint: 'status', realtimeSafe: true },
  { id: 'settings', command: '$$', hint: 'settings' },
  { id: 'offsets', command: '$#', hint: 'offsets' },
  { id: 'parser', command: '$G', hint: 'parser' },
  { id: 'build', command: '$I', hint: 'build' },
  { id: 'origin', command: 'G0 X0 Y0', hint: 'origin', confirm: true, motion: true },
];

export interface MachineGate {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
  /** null while the settings are unknown. */
  homingEnabled: boolean | null;
}

/** The server rejects raw lines and MDI while a program streams (workflow `running`); a paused program allows them. */
export const programBlocksCommands = (workflowState: string): boolean => workflowState === 'running';

export const visibleQuickCommands = (homingEnabled: boolean | null): QuickCommand[] => (
  QUICK_COMMANDS.filter((q) => !q.needsHoming || homingEnabled === true)
);

/** Can this chip be used right now? */
export const canUseQuickCommand = (q: Pick<QuickCommand, 'realtimeSafe' | 'motion'>, gate: MachineGate): boolean => {
  if (!gate.isOpen) {
    return false;
  }
  if (q.realtimeSafe) {
    return true;
  }
  if (programBlocksCommands(gate.workflowState)) {
    return false;
  }
  if (q.motion) {
    return isJogAllowed(gate);
  }
  return true;
};

/** Can free text (input, history, favourites) be sent right now? */
export const canSendText = (gate: Pick<MachineGate, 'isOpen' | 'workflowState'>, command: string): boolean => {
  if (!gate.isOpen) {
    return false;
  }
  return command.trim() === '?' || !programBlocksCommands(gate.workflowState);
};

/**
 * Pixels the composer must move up so it stays above the on-screen keyboard.
 * `rectBottom` is the composer's bottom edge in layout-viewport coordinates; the visual viewport is
 * the part of the page that is not covered by the keyboard.
 */
export const keyboardShift = (rectBottom: number, viewportTop: number, viewportHeight: number): number => (
  Math.max(0, Math.round(rectBottom - (viewportTop + viewportHeight)))
);
