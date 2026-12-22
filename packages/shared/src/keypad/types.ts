import type { KeypadMode } from './config';

/** Why an action was not executed. */
export type KeypadRefusal =
  | 'no-controller' | 'ambiguous-controller' | 'unsupported' | 'job-running' | 'job-active' | 'not-idle'
  | 'tool-change' | 'no-program' | 'error';

/** Broadcast to every client as `keypad:status` whenever something of it changes. */
export interface KeypadStatus {
  /** The platform can read evdev devices (Linux). */
  supported: boolean;
  enabled: boolean;
  connected: boolean;
  /** Device that is open (or that the service tries to open). */
  device: string | null;
  deviceName: string | null;
  mode: KeypadMode;
  stepIndex: number;
  /** Current step size in mm. */
  step: number;
  steps: number[];
  /** Key name of the last key press with a counter, so that two presses of one key are different statuses. */
  lastKey: { name: string; seq: number } | null;
  /** The last action and whether it was executed (or why not: `code` is stable, `message` is English). */
  lastAction: { action: string; ok: boolean; code?: KeypadRefusal; message?: string; seq: number } | null;
  /** Why the device is not connected (permission, missing, ...). */
  error: string | null;
  /** A client waits for the next key press (`keypad:learn`). */
  learning: boolean;
}

/** One entry of `GET /api/keypad/devices`. */
export interface KeypadDevice {
  /** Stable path (by-id when there is one). */
  path: string;
  /** Name from `/proc/bus/input/devices`, `null` when unknown. */
  name: string | null;
  /** `kbd` for a keyboard interface (the one to pick), `other` for mouse, consumer or system control nodes. */
  kind: 'kbd' | 'other';
}

/** Result of the `keypad:learn` acknowledgement. */
export interface KeypadLearnResult {
  code: number;
  name: string;
}
