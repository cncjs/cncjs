import { randomBytes } from 'crypto';
import logger from '../../lib/logger';
import { GRBL_ACTIVE_STATE_IDLE, GRBL_ACTIVE_STATE_JOG } from './constants';
import { machinePositionMm, settingOf } from './helpers/jogEnvelope';
import { MIN_MOVE_MM, formatWord } from './helpers/jogGuard';

const log = logger('controller:Grbl');

export const HEARTBEAT_TIMEOUT_MS = 300;
export const WATCHDOG_INTERVAL_MS = 20;

/** Motion of one streamed segment (ms). Short enough that a stalled stream stops within the lookahead. */
export const JOG_SLICE_MS = 60;
/** Lookahead on top of the stopping distance: covers the status report period and the slice (s). */
export const JOG_LOOKAHEAD_S = 0.2;
/** Hard cap of the distance the planner may hold ahead of the machine (path mm): the worst-case overrun. */
export const JOG_MAX_AHEAD_MM = 40;
/** Segments written and not yet acknowledged. */
export const JOG_MAX_OUTSTANDING = 2;
export const JOG_MIN_SEGMENT_MM = 0.05;
/** The session asks for a status report this often; without one for JOG_STATUS_STALE_MS it stops. */
export const JOG_STATUS_INTERVAL_MS = 100;
export const JOG_STATUS_STALE_MS = 500;
/** How long a new jog waits for the `G4P0` that follows a cancel. */
export const JOG_CANCEL_SYNC_TIMEOUT_MS = 2000;
/** The machine has been Idle this long with nothing outstanding: the jog is over. */
export const JOG_FINISH_IDLE_MS = 400;
/** Acceleration assumed when `$120..$122` are missing (mm/s^2). */
const DEFAULT_ACCEL_MM_S2 = 10;

const AXIS_SETTING = { x: 0, y: 1, z: 2 };

/**
 * Dead-man switch and streamer of continuous jogging (PLAN 5C.1, B17).
 *
 * A client starts a jog (`jog:start`) and keeps it alive with a heartbeat (`jog:heartbeat`, every 100 ms).
 * The server does NOT hand Grbl one long `$J=` line. It streams SHORT segments (about JOG_SLICE_MS of
 * motion each) and only keeps the planner a bounded distance ahead of the machine (see `lookahead()`).
 * Grbl's planner always plans to stop at the end of what it holds, so
 *
 *   worst-case overrun when everything stalls (process, serial port, USB) =
 *     min(JOG_MAX_AHEAD_MM, v^2 / 2a + v * JOG_LOOKAHEAD_S) + one segment (v * JOG_SLICE_MS)
 *
 * e.g. 1000 mm/min on a 25 mm/s^2 axis: 5.6 + 3.3 + 1.0 = ~10 mm; 4000 mm/min: 40 + 4 = 44 mm. A jog line
 * of up to 1000 mm used to be queued in one piece.
 *
 * The jog ends (jog cancel 0x85 followed by `G4P0`) as soon as
 *
 *   - the heartbeat is silent for more than HEARTBEAT_TIMEOUT_MS (frozen tab, dead network),
 *   - no status report arrives for JOG_STATUS_STALE_MS, or Grbl answers a segment with an error,
 *   - the owning socket disconnects, the client says so (`jog:cancel`), or a new start replaces it.
 *
 * After a cancel Grbl may drop jog lines still in its receive buffer, so no new session is accepted until
 * the `ok` of `G4P0` came back and the machine left Jog (or JOG_CANCEL_SYNC_TIMEOUT_MS passed).
 * Any 0x85 written to the port (also a plain `jogCancel` command) takes this path via
 * `noteCancel()` / `cancelSent()`. The timer runs only while a session or a cancel is in progress.
 */
class JogSession {
  active = null; // see start()

  lastOwnerId = null; // owner of the most recent jog, kept after the session ended

  timer = null;

  // After a 0x85: waiting for the ok of `G4P0` { startedAt, acked }
  stopping = null;

  lastStatusAt = 0;

  /**
   * @param {object} ctrl The controller facade (`command`, `write`, `link`, `runner`, `state`).
   * @param {object} [options]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.intervalMs]
   * @param {function} [options.now]
   */
  constructor(ctrl, options = {}) {
    this.ctrl = ctrl;
    this.timeoutMs = options.timeoutMs || HEARTBEAT_TIMEOUT_MS;
    this.intervalMs = options.intervalMs || WATCHDOG_INTERVAL_MS;
    this.now = options.now || Date.now;
  }

  /**
   * Registers a session for `socketId` and sends its first segment. A running session must be cancelled by
   * the caller first (`isActive()`). Returns the new id.
   * @param {string} socketId
   * @param {object} plan `{directions: [axis, -1|1][], feedMmPerMin, startMm, room}` from `planJog()`.
   */
  start(socketId, plan) {
    const startedAt = this.now();
    const id = randomBytes(8).toString('hex');
    const axes = plan.directions.map(([axis]) => axis);
    const pathFactor = Math.sqrt(axes.length);
    const feedMmS = this.limitFeed(plan.feedMmPerMin, axes) / 60;
    const accel = this.accelerationOf(axes);
    const aheadPath = Math.min(JOG_MAX_AHEAD_MM, (feedMmS * feedMmS) / (2 * accel) + feedMmS * JOG_LOOKAHEAD_S);
    this.active = {
      id,
      socketId,
      startedAt,
      lastBeat: startedAt,
      plan,
      primary: plan.directions[0],
      segment: Math.max(JOG_MIN_SEGMENT_MM, (feedMmS * JOG_SLICE_MS / 1000) / pathFactor),
      aheadTarget: aheadPath / pathFactor, // per axis; every axis travels the same distance
      sent: 0, // per axis, mm
      outstanding: 0,
      lastSendAt: startedAt,
      lastStatusRequestAt: startedAt,
      exhausted: false,
    };
    this.lastOwnerId = socketId;
    this.lastStatusAt = startedAt;
    this.ensureTimer();
    log.debug(`Jog session ${id} started by socket ${socketId}`);
    this.stream();
    return id;
  }

  /** Feed (mm/min) limited by the axes' maximum rates `$110..$112`. */
  limitFeed(feedMmPerMin, axes) {
    return axes.reduce((feed, axis) => {
      const rate = settingOf(this.ctrl, `$11${AXIS_SETTING[axis]}`);
      return rate > 0 ? Math.min(feed, rate) : feed;
    }, feedMmPerMin);
  }

  /** The slowest acceleration of the moving axes (mm/s^2). */
  accelerationOf(axes) {
    const slowest = axes.reduce((min, axis) => {
      const accel = settingOf(this.ctrl, `$12${AXIS_SETTING[axis]}`);
      return accel > 0 ? Math.min(min, accel) : min;
    }, Infinity);
    return Number.isFinite(slowest) ? slowest : DEFAULT_ACCEL_MM_S2;
  }

  /** @returns {boolean} true when `id` is the active session. */
  heartbeat(id) {
    if (!this.active || this.active.id !== id) {
      return false;
    }
    this.active.lastBeat = this.now();
    return true;
  }

  isActive(id) {
    return !!this.active && (id === undefined || this.active.id === id);
  }

  /** True while a cancel is completing (the `G4P0` has not been acknowledged yet): no jog may start. */
  isStopping() {
    return this.stopping !== null;
  }

  /** Sends the jog cancel and ends the session; false when `id` is not the active session. */
  cancelById(id, reason) {
    if (!this.active || this.active.id !== id) {
      return false;
    }
    this.cancel(reason);
    return true;
  }

  cancel(reason) {
    const session = this.active;
    if (!session) {
      return;
    }
    this.end();
    log.info(`Jog session ${session.id} cancelled: ${reason}`);
    this.ctrl.command('jogCancel');
  }

  /** Ends the session without sending anything (a jog cancel is on its way anyway). */
  end() {
    this.active = null;
    this.clearTimerIfIdle();
  }

  /** Called for every 0x85 byte, just before it is written to the port. */
  noteCancel() {
    this.end();
  }

  /** Called right after a 0x85 was written: Grbl is told to sync (`G4P0`) and no jog starts before its ok. */
  cancelSent() {
    if (this.stopping) {
      return;
    }
    this.stopping = { startedAt: this.now(), acked: false };
    this.ctrl.link.write('G4P0\n');
    this.ensureTimer();
  }

  /** The runner saw a status report. */
  noteStatus() {
    this.lastStatusAt = this.now();
  }

  /**
   * An `ok` arrived. Returns true when it belonged to the jog (a streamed segment or the `G4P0`), so the
   * feeder must not take it for the reply of an MDI line.
   */
  noteOk() {
    if (this.stopping && !this.stopping.acked) {
      this.stopping.acked = true;
      return true;
    }
    if (this.active && this.active.outstanding > 0) {
      this.active.outstanding -= 1;
      return true;
    }
    return false;
  }

  /** An `error:N` arrived. Returns true when it belonged to the jog. */
  noteError(code) {
    if (this.stopping && !this.stopping.acked) {
      this.stopping.acked = true;
      return true;
    }
    const session = this.active;
    if (session && session.outstanding > 0) {
      session.outstanding -= 1;
      this.cancel(`grbl-error-${code}`);
      return true;
    }
    return false;
  }

  /** Distance travelled along the primary axis since the start (mm, per axis), or null without a position. */
  travelled(session) {
    const [axis, direction] = session.primary;
    const position = machinePositionMm(this.ctrl, axis);
    const start = session.plan.startMm[axis];
    if (position === null || start === null || start === undefined) {
      return null;
    }
    return Math.max(0, direction * (position - start));
  }

  /** Writes the next segment when the planner has less than `aheadTarget` queued. */
  stream() {
    const session = this.active;
    if (!session || session.exhausted || session.outstanding >= JOG_MAX_OUTSTANDING) {
      return;
    }
    const travelled = this.travelled(session);
    if (travelled === null) {
      return;
    }
    const ahead = Math.max(0, session.sent - travelled);
    if (ahead >= session.aheadTarget) {
      return;
    }
    const length = Math.min(session.segment, session.plan.room - session.sent);
    if (!(length >= MIN_MOVE_MM)) {
      session.exhausted = true; // the envelope ends here; what is queued runs out on its own
      return;
    }
    const words = session.plan.directions.map(([axis, direction]) => `${axis.toUpperCase()}${formatWord(direction * length)}`);
    const line = `$J=G91 G21 ${words.join(' ')} F${formatWord(session.plan.feedMmPerMin)}`;
    session.sent += length;
    session.outstanding += 1;
    session.lastSendAt = this.now();
    this.ctrl.link.write(`${line}\n`);
  }

  check() {
    const now = this.now();
    const session = this.active;
    if (session) {
      if (now - session.lastBeat > this.timeoutMs) {
        this.cancel('heartbeat-timeout');
      } else if (now - this.lastStatusAt > JOG_STATUS_STALE_MS) {
        this.cancel('no-status');
      } else {
        this.checkActive(session, now);
      }
    }
    if (this.stopping) {
      this.checkStopping(now);
    }
  }

  checkActive(session, now) {
    const activeState = this.ctrl.runner?.state?.status?.activeState || '';
    if (activeState && activeState !== GRBL_ACTIVE_STATE_IDLE && activeState !== GRBL_ACTIVE_STATE_JOG) {
      this.cancel(`state-${activeState}`);
      return;
    }
    if (now - session.lastStatusRequestAt >= JOG_STATUS_INTERVAL_MS) {
      session.lastStatusRequestAt = now;
      this.ctrl.link.write('?');
    }
    this.stream();
    if (activeState === GRBL_ACTIVE_STATE_IDLE && session.outstanding === 0 && now - session.lastSendAt > JOG_FINISH_IDLE_MS) {
      log.info(`Jog session ${session.id} finished`);
      this.end();
    }
  }

  checkStopping(now) {
    const stopping = this.stopping;
    const activeState = this.ctrl.runner?.state?.status?.activeState || '';
    const settled = stopping.acked && activeState !== GRBL_ACTIVE_STATE_JOG;
    const timedOut = now - stopping.startedAt > JOG_CANCEL_SYNC_TIMEOUT_MS;
    if (settled || timedOut) {
      if (timedOut && !settled) {
        log.warn(`Jog cancel not confirmed after ${JOG_CANCEL_SYNC_TIMEOUT_MS} ms (G4P0 without reply)`);
      }
      this.stopping = null;
      this.clearTimerIfIdle();
    }
  }

  ensureTimer() {
    if (this.timer === null) {
      this.timer = setInterval(() => this.check(), this.intervalMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }
  }

  clearTimerIfIdle() {
    if (this.timer !== null && !this.active && !this.stopping) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** A client socket went away: cancel its session, or a jog it started that still runs. */
  onDisconnect(socketId) {
    if (this.active && this.active.socketId === socketId) {
      this.cancel('disconnect');
      return;
    }
    const activeState = this.ctrl.state && this.ctrl.state.status && this.ctrl.state.status.activeState;
    if (activeState === GRBL_ACTIVE_STATE_JOG && this.lastOwnerId === socketId) {
      log.info(`Socket ${socketId} left while the machine is jogging`);
      this.ctrl.command('jogCancel');
    }
  }

  destroy() {
    this.active = null;
    this.stopping = null;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export default JogSession;
