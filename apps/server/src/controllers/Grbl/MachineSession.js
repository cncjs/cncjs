import { MACHINE_EVENT_NAMES, createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';

// Minimum time between two published `machine:state` events (<= 10 Hz).
export const MACHINE_STATE_INTERVAL_MS = 100;

const MACHINE_EVENTS = new Set(MACHINE_EVENT_NAMES);

// Events that must reach the clients at once, whatever the throttle says.
const IMMEDIATE_EVENTS = new Set(['serialport:open', 'serialport:close']);

/**
 * Server-side normalization of a controller's machine state (PLAN 2.4).
 *
 * Feeds the very events the clients receive (via `ClientHub#onEmit`, so it also runs with
 * zero sockets attached) into the shared reducer and publishes the result as
 * `machine:state` `{ seq, state }`:
 *
 * - `seq` grows by one per state change and never goes back during the life of the session.
 *   Throttled-away intermediate states leave gaps; a client only ignores `seq` lower than the
 *   last one it applied.
 * - Publishing is leading + trailing with a 100 ms window: the first change after a quiet
 *   period goes out immediately, changes inside the window coalesce into one trailing publish
 *   that carries the newest state. `serialport:open/close` bypass the window.
 * - The publish happens after the legacy event reached the sockets (`ClientHub#afterEmit`), so a
 *   client sees `serialport:open` (with the capability) before the first `machine:state`.
 * - `snapshot()` is what a newly attached socket gets.
 *
 * Plain JS and Grbl-agnostic: the other controllers can adopt it when they get a `capabilities` entry.
 */
class MachineSession {
  state = createInitialMachineState();

  seq = 0;

  lastSentSeq = 0;

  timer = null;

  trailing = false;

  constructor(hub, { intervalMs = MACHINE_STATE_INTERVAL_MS } = {}) {
    this.hub = hub;
    this.intervalMs = intervalMs;
    this.unsubscribe = [
      hub.onEmit((eventName, ...args) => this.apply(eventName, ...args)),
      hub.afterEmit((eventName) => this.afterEmit(eventName)),
    ];
  }

  // Applies one controller event. The arguments are copied through JSON, i.e. exactly as the
  // clients receive them, so server and client reducers see identical input (and later
  // mutations of the controller's objects cannot leak into the state).
  apply(eventName, ...args) {
    if (!MACHINE_EVENTS.has(eventName)) {
      return false;
    }
    const wire = args.map(arg => (arg === undefined ? undefined : JSON.parse(JSON.stringify(arg))));
    const next = reduceMachineEvent(this.state, eventName, ...wire);
    if (next === this.state) {
      return false;
    }
    this.state = next;
    this.seq += 1;
    return true;
  }

  snapshot() {
    return { seq: this.seq, state: this.state };
  }

  afterEmit(eventName) {
    if (this.seq === this.lastSentSeq) {
      return;
    }
    if (IMMEDIATE_EVENTS.has(eventName)) {
      this.publish();
      return;
    }
    if (this.timer) {
      this.trailing = true;
      return;
    }
    this.publish();
  }

  publish() {
    this.lastSentSeq = this.seq;
    this.trailing = false;
    this.startWindow();
    this.hub.broadcast('machine:state', this.snapshot());
  }

  startWindow() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.trailing && this.seq !== this.lastSentSeq) {
        this.publish();
      }
      this.trailing = false;
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  destroy() {
    clearTimeout(this.timer);
    this.timer = null;
    this.trailing = false;
    this.unsubscribe.forEach(off => off());
    this.unsubscribe = [];
  }
}

export default MachineSession;
