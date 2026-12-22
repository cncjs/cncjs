import { TABLET_CONTROLLER } from './stateTone';

/** The machine-level actions that are reachable from the Jog screen and the menu (desktop: Referenzfahrt, Ruhezustand, Freigabe). */
export type MachineAction = 'home' | 'sleep' | 'unlock';

export const MACHINE_ACTIONS: readonly MachineAction[] = ['home', 'sleep', 'unlock'];

export interface MachineActionGate {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
  /** Grbl `$22=1`. The tablet treats not-yet-known settings as enabled (Grbl answers with an error if not). */
  homingEnabled: boolean;
}

/** Idle and Alarm are the only states in which Grbl accepts `$H`, `$SLP` and `$X` and they make sense. */
const ACTION_STATES: readonly string[] = ['Idle', 'Alarm'];

/** True when the action may be used right now. Never while a program runs, is paused, holds or jogs. */
export const canUseMachineAction = (action: MachineAction, gate: MachineActionGate): boolean => {
  if (!gate.isOpen || gate.controllerType !== TABLET_CONTROLLER) {
    return false;
  }
  if (gate.workflowState !== 'idle' || !ACTION_STATES.includes(gate.activeState)) {
    return false;
  }
  return action !== 'home' || gate.homingEnabled;
};

/** Homing moves the machine and Sleep switches the motors off: both ask first. Unlock is harmless. */
export const needsMachineActionConfirm = (action: MachineAction): boolean => action !== 'unlock';

/** Unlock is the way out of an Alarm: it gets the warn look then. */
export const isMachineActionHighlighted = (action: MachineAction, activeState: string): boolean => (
  action === 'unlock' && activeState === 'Alarm'
);
