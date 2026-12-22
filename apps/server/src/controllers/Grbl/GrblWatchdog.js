import logger from '../../lib/logger';
import { GRBL_ACTIVE_STATE_IDLE } from './constants';

const log = logger('controller:Grbl');

/** The port is open but no status report came for this long: the controller does not answer (ms). */
export const STATUS_SILENCE_MS = 2000;
/** A serial write that is not through after this long: the port does not take data (ms). */
export const WRITE_STALL_MS = 2000;
export const WATCHDOG_CHECK_MS = 500;
/** The reply to a dropped jog line never came: stop waiting for it after this long (ms). */
export const STUCK_JOG_REPLY_MS = 3000;
/**
 * Grbl sends no status report while it homes (`$H`, `$HX`...), and a search over 1.5 × max travel at a slow
 * seek rate takes minutes: no "not responding" until the reply of the homing line, at most this long (ms).
 */
export const HOMING_MAX_MS = 10 * 60 * 1000;

export const HEALTH_NO_STATUS = 'no-status';
export const HEALTH_WRITE_STALL = 'write-stall';

const isJogLine = (command) => /^\s*\$J=/i.test(command);

/**
 * Controller health (B17.4). Grbl answers every `?` within milliseconds, so an open port without a status
 * report for STATUS_SILENCE_MS, or a serial write that does not complete for WRITE_STALL_MS, means the
 * controller or the USB link is stuck (a frozen USB CDC device, a wedged adapter). It then
 *
 *   - logs ONE error (and one line when it recovers),
 *   - broadcasts `controller:health` `{responding, reason, since}`, which the shared machine state carries
 *     to every client (tablet and desktop show "controller not responding" with a Reconnect action).
 *
 * It does not restart the port by itself: a reset of Grbl in the middle of a job is the user's decision.
 * Also releases a feeder that waits for the reply of a jog line Grbl dropped (see `jogCancel`).
 *
 * The timer runs while the port is armed (`arm()` on open, `stop()` on destroy).
 */
class GrblWatchdog {
  timer = null;

  responding = true;

  reason = null;

  since = null;

  armedAt = 0;

  lastStatusAt = 0;

  pendingSince = null;

  homingSince = null;

  /**
   * @param {object} host The controller: `isOpen`, `connection`, `emit`, `feeder`, `runner`.
   * @param {object} [options]
   * @param {number} [options.intervalMs]
   * @param {function} [options.now]
   */
  constructor(host, { intervalMs = WATCHDOG_CHECK_MS, now = Date.now } = {}) {
    this.host = host;
    this.intervalMs = intervalMs;
    this.now = now;
  }

  /** The port was (re)opened: count the silence from now on. */
  arm() {
    this.armedAt = this.now();
    this.lastStatusAt = 0;
    this.homingSince = null;
    this.clearFlag();
    if (this.timer === null) {
      this.timer = setInterval(() => this.check(), this.intervalMs);
      if (typeof this.timer.unref === 'function') {
        this.timer.unref();
      }
    }
  }

  stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  noteStatus() {
    this.lastStatusAt = this.now();
    // A status report proves the controller talks; a write that is still stuck keeps the flag until it is through
    if (!this.responding && this.reason === HEALTH_NO_STATUS) {
      this.recover();
    }
  }

  /** A homing line was written: Grbl stays silent until its reply. */
  noteHoming() {
    this.homingSince = this.now();
  }

  /** The reply (`ok`, `error`) or an alarm ended the homing cycle: count the silence from now on. */
  homingDone() {
    if (this.homingSince !== null) {
      this.homingSince = null;
      this.lastStatusAt = this.now();
    }
  }

  /** The reason the controller counts as not responding, or null. */
  diagnose(now) {
    const { connection } = this.host;
    const stalledMs = connection && typeof connection.writeStallMs === 'function' ? connection.writeStallMs(now) : 0;
    if (stalledMs > WRITE_STALL_MS) {
      return HEALTH_WRITE_STALL;
    }
    const homing = this.homingSince !== null && now - this.homingSince < HOMING_MAX_MS;
    if (!homing && now - Math.max(this.lastStatusAt, this.armedAt, this.homingSince || 0) > STATUS_SILENCE_MS) {
      return HEALTH_NO_STATUS;
    }
    return null;
  }

  check() {
    const { host } = this;
    if (!host.isOpen()) {
      return;
    }
    const now = this.now();
    const reason = this.diagnose(now);
    if (reason && (this.responding || reason !== this.reason)) {
      this.trip(reason, now);
    } else if (!reason && !this.responding) {
      this.recover();
    }
    this.releaseStuckJogReply(now);
  }

  trip(reason, now) {
    const first = this.responding;
    this.responding = false;
    this.reason = reason;
    if (first) {
      this.since = now;
      const detail = reason === HEALTH_WRITE_STALL
        ? `a serial write has not completed for more than ${WRITE_STALL_MS} ms`
        : `no status report for more than ${STATUS_SILENCE_MS} ms`;
      log.error(`Controller on "${this.host.options.port}" is not responding: ${detail}`);
    }
    this.publish();
  }

  recover() {
    log.info(`Controller on "${this.host.options.port}" responds again`);
    this.clearFlag();
    this.publish();
  }

  clearFlag() {
    const changed = !this.responding;
    this.responding = true;
    this.reason = null;
    this.since = null;
    return changed;
  }

  publish() {
    this.host.emit('controller:health', this.toJSON());
  }

  toJSON() {
    return { responding: this.responding, reason: this.reason, since: this.since };
  }

  // A pending reply to a jog line that Grbl dropped with its receive buffer blocks the feeder for good.
  releaseStuckJogReply(now) {
    const { feeder, runner } = this.host;
    if (!feeder || !feeder.isPending() || !isJogLine(feeder.lastSent)) {
      this.pendingSince = null;
      return;
    }
    if (this.pendingSince === null || this.pendingSince === undefined) {
      this.pendingSince = now;
      return;
    }
    const activeState = runner && runner.state && runner.state.status ? runner.state.status.activeState : '';
    if (now - this.pendingSince > STUCK_JOG_REPLY_MS && activeState === GRBL_ACTIVE_STATE_IDLE) {
      log.warn('No reply to a jog line from Grbl while Idle; the feeder stops waiting for it');
      feeder.releasePending(isJogLine);
      this.pendingSince = null;
      if (feeder.size() > 0) {
        feeder.next();
      }
    }
  }
}

export default GrblWatchdog;
