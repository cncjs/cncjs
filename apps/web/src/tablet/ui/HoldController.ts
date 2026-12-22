import {
  type HoldEndReason,
  type HoldEvent,
  type HoldState,
  INITIAL_HOLD_STATE,
  reduceHold,
} from './holdMachine';

export interface HoldCallbacks {
  onHoldStart?: () => void;
  onHoldEnd?: (reason: HoldEndReason) => void;
  /** Called every `repeatMs` while held (not for the first press). */
  onHoldRepeat?: () => void;
}

export interface HoldControllerOptions {
  repeatMs?: number;
  /** Injectable for tests. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: any) => void;
}

/**
 * Drives the hold state machine and fires the callbacks. `callbacks` is read at call time so the
 * owner can swap handlers between renders without losing an active hold.
 */
export class HoldController {
  private state: HoldState = INITIAL_HOLD_STATE;

  private timer: unknown = null;

  private callbacks: HoldCallbacks;

  private options: HoldControllerOptions;

  constructor(callbacks: HoldCallbacks, options: HoldControllerOptions = {}) {
    this.callbacks = callbacks;
    this.options = options;
  }

  update(callbacks: HoldCallbacks, options: HoldControllerOptions = {}): void {
    this.callbacks = callbacks;
    this.options = options;
  }

  get isHolding(): boolean {
    return this.state.phase === 'holding';
  }

  dispatch(event: HoldEvent): void {
    const { state, effect } = reduceHold(this.state, event);
    this.state = state;
    if (!effect) {
      return;
    }
    if (effect.kind === 'start') {
      this.startRepeat();
      this.callbacks.onHoldStart?.();
    } else {
      this.stopRepeat();
      this.callbacks.onHoldEnd?.(effect.reason);
    }
  }

  private startRepeat(): void {
    const { repeatMs } = this.options;
    if (!repeatMs || repeatMs <= 0) {
      return;
    }
    const set = this.options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.timer = set(() => {
      if (this.isHolding) {
        this.callbacks.onHoldRepeat?.();
      }
    }, repeatMs);
  }

  private stopRepeat(): void {
    if (this.timer !== null) {
      const clear = this.options.clearInterval ?? ((handle) => clearInterval(handle));
      clear(this.timer);
      this.timer = null;
    }
  }
}
