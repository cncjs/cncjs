/**
 * Maps the machine state to a display tone. Pure on purpose: the colors themselves live in
 * styles/tokens.styl (`--t-state-<tone>-bg|fg`) and are contrast-tested there.
 */
export type StateTone =
  | 'idle'
  | 'run'
  | 'hold'
  | 'jog'
  | 'alarm'
  | 'door'
  | 'home'
  | 'check'
  | 'sleep'
  | 'offline'
  | 'unsupported';

export const STATE_TONES: readonly StateTone[] = [
  'idle', 'run', 'hold', 'jog', 'alarm', 'door', 'home', 'check', 'sleep', 'offline', 'unsupported',
];

export interface StateInput {
  isOpen: boolean;
  controllerType: string;
  /** Grbl active state as reported (`Idle`, `Run`, ...); '' when no status report arrived yet. */
  activeState: string;
}

const GRBL_TONES: Record<string, StateTone> = {
  Idle: 'idle',
  Run: 'run',
  Hold: 'hold',
  Jog: 'jog',
  Alarm: 'alarm',
  Door: 'door',
  Home: 'home',
  Check: 'check',
  Sleep: 'sleep',
};

export const TABLET_CONTROLLER = 'Grbl';

/** Tone of the status pill. Not connected, an unsupported controller and unknown states are distinct tones. */
export const toneForState = ({ isOpen, controllerType, activeState }: StateInput): StateTone => {
  if (!isOpen) {
    return 'offline';
  }
  if (controllerType !== TABLET_CONTROLLER) {
    return 'unsupported';
  }
  return GRBL_TONES[activeState] ?? 'offline';
};

/** Motion commands are only safe in these states (see docs/tablet-ui.md). */
export const JOG_STATES: readonly string[] = ['Idle', 'Jog'];

export interface MotionInput {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
}

/** True when starting a jog is allowed: connected Grbl that is Idle or already Jogging. */
export const isJogAllowed = ({ isOpen, controllerType, activeState }: MotionInput): boolean => (
  isOpen && controllerType === TABLET_CONTROLLER && JOG_STATES.includes(activeState)
);

/** True when the machine is in a state where a feed hold makes sense. */
export const canFeedHold = (activeState: string): boolean => activeState === 'Run' || activeState === 'Jog';

/** True when cycle start (`~`) resumes something. */
export const canResume = (activeState: string): boolean => activeState === 'Hold' || activeState === 'Door';
