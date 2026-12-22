/**
 * State machine behind HoldButton. Safety-relevant: hold-to-jog starts motion on `start` and must
 * stop it on `end`, so `end` has to fire exactly once for every `start`, whatever way the finger
 * (or the page) goes away. Pure functions, no DOM, no timers: see HoldController for the glue.
 */
export type HoldSource = number | string; // pointerId, or 'key' for keyboard holds

export type HoldEndReason =
  | 'release' // pointerup / key up
  | 'cancel' // pointercancel
  | 'lost-capture' // lostpointercapture
  | 'blur' // window or element lost focus
  | 'hidden' // page hidden (tab switch, screen lock, app switch)
  | 'disabled' // the control became disabled while held
  | 'unmount'; // component removed while held

export type HoldState =
  | { phase: 'idle' }
  | { phase: 'holding'; source: HoldSource };

export type HoldEvent =
  | { type: 'down'; source: HoldSource }
  | { type: 'up'; source: HoldSource }
  | { type: 'cancel'; source: HoldSource }
  | { type: 'lost-capture'; source: HoldSource }
  | { type: 'blur' }
  | { type: 'hidden' }
  | { type: 'disabled' }
  | { type: 'unmount' };

export type HoldEffect = { kind: 'start' } | { kind: 'end'; reason: HoldEndReason } | null;

export interface HoldTransition {
  state: HoldState;
  effect: HoldEffect;
}

export const INITIAL_HOLD_STATE: HoldState = { phase: 'idle' };

const END_REASON = {
  up: 'release',
  cancel: 'cancel',
  'lost-capture': 'lost-capture',
} as const;

export const reduceHold = (state: HoldState, event: HoldEvent): HoldTransition => {
  if (event.type === 'down') {
    // A second finger (or a repeated keydown) never restarts or steals an active hold.
    if (state.phase === 'holding') {
      return { state, effect: null };
    }
    return { state: { phase: 'holding', source: event.source }, effect: { kind: 'start' } };
  }

  if (state.phase === 'idle') {
    return { state, effect: null };
  }

  if (event.type === 'up' || event.type === 'cancel' || event.type === 'lost-capture') {
    // Events of other pointers are not ours.
    if (event.source !== state.source) {
      return { state, effect: null };
    }
    return { state: INITIAL_HOLD_STATE, effect: { kind: 'end', reason: END_REASON[event.type] } };
  }

  // blur, hidden, disabled, unmount end any hold unconditionally.
  return { state: INITIAL_HOLD_STATE, effect: { kind: 'end', reason: event.type } };
};
