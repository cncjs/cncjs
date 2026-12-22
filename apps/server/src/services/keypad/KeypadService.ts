import type { Readable } from 'stream';
import {
  keyName,
  normalizeKeypadConfig,
  type KeypadConfig,
  type KeypadDevice,
  type KeypadLearnResult,
  type KeypadMode,
  type KeypadRefusal,
  type KeypadStatus,
} from '@cncjs-next/shared/keypad';
import logger from '../../lib/logger';
import {
  checkJog,
  runControllerAction,
  stepJogLine,
  type ActionResult,
  type KeypadController,
} from './actions';
import { pickDefaultDevice } from './devices';
import { EventDecoder, KEY_PRESS, KEY_RELEASE, KEY_REPEAT, inputEventSize } from './evdev';

// lib/logger.js is untyped (it exports `{}` to TypeScript)
const log = logger('service:keypad') as unknown as Record<'debug' | 'info' | 'warn', (message: string) => void>;

/** Server error codes of `jog:start` that mean "not now, the machine is still stopping or busy". */
const JOG_BUSY_CODES = new Set(['ERR_JOG_NOT_ALLOWED', 'ERR_JOG_STOPPING', 'ERR_JOG_BUSY']);

export const DEFAULT_RETRY_MS = 3000;
export const HEARTBEAT_MS = 100;
/** With autorepeat: a held key without a repeat event for this long counts as released (dongle out of range). */
export const REPEAT_STALE_MS = 1000;
/** No continuous jog from a keypad lasts longer than this, whatever the device says (B17.3). */
export const MAX_HOLD_MS = 20_000;
export const LEARN_TIMEOUT_MS = 15_000;
/** Every keypad jog is one dead-man session with this origin id (the jog code needs a socket-like origin). */
export const KEYPAD_ORIGIN = { id: 'keypad' };

export interface OpenController {
  port: string;
  controller: KeypadController;
}

export interface KeypadDeps {
  /** `process.platform`; only `linux` can read evdev devices. */
  platform: string;
  /** `process.arch`, decides the size of an input_event. */
  arch: string;
  /** The raw `keypad` object of `.cncrc`. */
  getConfig(): unknown;
  listDevices(): Promise<KeypadDevice[]>;
  /** Opens an evdev node. The stream emits `open` once it is readable, `error`/`close` when it goes away. */
  openDevice(path: string): Readable;
  /** The controllers that are open right now. */
  listControllers(): OpenController[];
  publish(status: KeypadStatus): void;
  retryMs?: number;
  heartbeatMs?: number;
  now?: () => number;
}

export interface WireError {
  code: string;
  message: string;
}

const wireError = (code: string, message: string): WireError => ({ code, message });

interface Hold {
  key: number;
  ctrl: KeypadController;
  /** Dead-man session id, `null` until `jog:start` answered. */
  id: string | null;
  released: boolean;
  startedAt: number;
  lastLive: number;
  timer: ReturnType<typeof setInterval> | null;
}

interface PendingLearn {
  owner: string | null;
  resolve(result: KeypadLearnResult): void;
  reject(error: WireError): void;
  timer: ReturnType<typeof setTimeout>;
}

const AXIS_ACTION = /^jog:([xyz])([+-])$/;

const initialStepIndex = (steps: readonly number[]): number => Math.max(0, steps.indexOf(1));

class KeypadService {
  private readonly deps: KeypadDeps;

  private readonly now: () => number;

  private config: KeypadConfig;

  private mode: KeypadMode;

  private stepIndex: number;

  private stream: Readable | null = null;

  private decoder: EventDecoder;

  private connected = false;

  private deviceName: string | null = null;

  private devicePath: string | null = null;

  private error: string | null = null;

  private lastLoggedError: string | null = null;

  private connecting = false;

  private started = false;

  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  private deviceRepeats = false;

  private hold: Hold | null = null;

  private learning: PendingLearn | null = null;

  private lastKey: KeypadStatus['lastKey'] = null;

  private lastAction: KeypadStatus['lastAction'] = null;

  private seq = 0;

  private warnedUnsupported = false;

  constructor(deps: KeypadDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.config = normalizeKeypadConfig(deps.getConfig());
    this.mode = this.config.mode;
    this.stepIndex = initialStepIndex(this.config.steps);
    this.decoder = new EventDecoder(inputEventSize(deps.arch));
  }

  get supported(): boolean {
    return this.deps.platform === 'linux';
  }

  getConfig(): KeypadConfig {
    return this.config;
  }

  getStatus(): KeypadStatus {
    return {
      supported: this.supported,
      enabled: this.config.enabled,
      connected: this.connected,
      device: this.devicePath,
      deviceName: this.deviceName,
      mode: this.mode,
      stepIndex: this.stepIndex,
      step: this.config.steps[this.stepIndex],
      steps: [...this.config.steps],
      lastKey: this.lastKey,
      lastAction: this.lastAction,
      error: this.error,
      learning: this.learning !== null,
    };
  }

  start(): void {
    this.started = true;
    this.applyConfig(true);
  }

  stop(): void {
    this.started = false;
    this.disconnect('stopped');
    this.cancelLearn('ERR_KEYPAD_STOPPED', 'The keypad service stopped');
  }

  /** Re-reads `.cncrc` (after a REST write or a hand edit) and applies it without a restart. */
  reconfigure(): void {
    this.applyConfig(false);
  }

  // ---- configuration ------------------------------------------------------------------------------------

  private applyConfig(initial: boolean): void {
    const previous = this.config;
    const next = normalizeKeypadConfig(this.deps.getConfig());
    this.config = next;

    // Switching the keypad on starts from the configured mode and step again
    const enabling = next.enabled && !previous.enabled;
    if (initial || enabling || next.mode !== previous.mode) {
      this.mode = next.mode;
    }
    if (initial || enabling || JSON.stringify(next.steps) !== JSON.stringify(previous.steps)) {
      this.stepIndex = initialStepIndex(next.steps);
    }
    this.stepIndex = Math.min(this.stepIndex, next.steps.length - 1);

    if (next.enabled && !this.supported) {
      if (!this.warnedUnsupported) {
        this.warnedUnsupported = true;
        log.warn(`The keypad needs Linux (evdev); it stays disabled on "${this.deps.platform}"`);
      }
    }

    const deviceChanged = next.device !== previous.device;
    if (!next.enabled || !this.supported || deviceChanged) {
      this.disconnect(next.enabled ? 'device changed' : 'disabled');
    }
    if (next.enabled && this.supported && !this.stream && !this.connecting) {
      this.clearRetry();
      void this.connect();
    }
    this.publish();
  }

  // ---- device connection --------------------------------------------------------------------------------

  private async connect(): Promise<void> {
    if (!this.started || !this.config.enabled || !this.supported || this.stream || this.connecting) {
      return;
    }
    this.connecting = true;
    let path: string | null = null;
    let name: string | null = null;
    try {
      const devices = await this.deps.listDevices();
      const wanted = this.config.device;
      const match = wanted ? devices.find((device) => device.path === wanted) : pickDefaultDevice(devices);
      path = wanted || (match ? match.path : null);
      name = match ? match.name : null;
    } catch {
      path = this.config.device || null;
    }
    this.connecting = false;

    // The configuration may have changed while the device list was read
    if (!this.started || !this.config.enabled || this.stream) {
      return;
    }
    if (!path) {
      this.fail('No keypad found (no /dev/input/by-id/*-event-kbd)');
      return;
    }

    this.devicePath = path;
    this.deviceName = name;
    let stream: Readable;
    try {
      stream = this.deps.openDevice(path);
    } catch (err) {
      this.fail(`Cannot open ${path}: ${(err as Error).message}`);
      return;
    }
    this.stream = stream;
    this.decoder.reset();
    this.deviceRepeats = false;

    stream.on('open', () => {
      if (this.stream !== stream) {
        return;
      }
      this.connected = true;
      this.error = null;
      this.lastLoggedError = null;
      log.info(`Keypad connected: ${name || path}`);
      this.publish();
    });
    stream.on('data', (chunk: Buffer) => {
      if (this.stream !== stream) {
        return;
      }
      this.decoder.push(chunk).forEach((event) => this.handleKey(event.code, event.value));
    });
    stream.on('error', (err: NodeJS.ErrnoException) => {
      if (this.stream !== stream) {
        return;
      }
      this.lost(err.code === 'ENODEV' ? 'The keypad was unplugged' : `Cannot read ${path}: ${err.message}`);
    });
    const ended = () => {
      if (this.stream === stream) {
        this.lost('The keypad device closed');
      }
    };
    stream.on('close', ended);
    stream.on('end', ended);
  }

  /** Records why the device is not there and tries again later. */
  private fail(message: string): void {
    this.error = message;
    this.connected = false;
    if (message !== this.lastLoggedError) {
      this.lastLoggedError = message;
      log.warn(`Keypad: ${message}`);
    }
    this.publish();
    this.scheduleRetry();
  }

  private lost(message: string): void {
    this.disconnect('device lost');
    this.fail(message);
  }

  private scheduleRetry(): void {
    if (this.retryTimer || !this.started || !this.config.enabled || !this.supported) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, this.deps.retryMs ?? DEFAULT_RETRY_MS);
    this.retryTimer.unref?.();
  }

  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  /** Drops the stream, the retry and everything that depends on the device. A jog must never outlive it. */
  private disconnect(reason: string): void {
    this.clearRetry();
    this.cancelHold(reason);
    this.cancelLearn('ERR_KEYPAD_DISCONNECTED', 'The keypad is not connected');
    const stream = this.stream;
    this.stream = null;
    this.connected = false;
    if (stream) {
      stream.removeAllListeners('data');
      // A late error of a stream we dropped must not crash the process
      stream.on('error', () => {});
      stream.destroy();
    }
    if (!this.config.enabled) {
      this.devicePath = null;
      this.deviceName = null;
      this.error = null;
    }
    this.publish();
  }

  // ---- keys ---------------------------------------------------------------------------------------------

  private handleKey(code: number, value: number): void {
    if (value === KEY_REPEAT) {
      this.deviceRepeats = true;
    }
    // Panic stop (B17.3): while a jog is held, ANY key press ends it and does nothing else. A release that was
    // lost on the wireless link leaves the jog running; whatever key the user hits next must stop it first.
    if (this.hold && value === KEY_PRESS) {
      this.cancelHold(`panic, key ${keyName(code)} pressed`);
      return;
    }
    if (this.hold && this.hold.key === code) {
      if (value === KEY_RELEASE) {
        this.cancelHold('release');
        return;
      }
      this.hold.lastLive = this.now();
    }
    if (value !== KEY_PRESS) {
      return;
    }

    const name = keyName(code);
    if (this.learning) {
      this.finishLearn({ code, name });
      return;
    }

    this.seq += 1;
    this.lastKey = { name, seq: this.seq };
    const action = this.config.mapping[name];
    if (action) {
      this.record(action, this.execute(action, code));
    }
    this.publish();
  }

  private record(action: string, result: ActionResult): void {
    this.seq += 1;
    this.lastAction = result.ok
      ? { action, ok: true, seq: this.seq }
      : { action, ok: false, code: result.code, message: result.message, seq: this.seq };
    if (!result.ok) {
      log.warn(`Keypad action "${action}" not executed: ${result.message}`);
    }
  }

  private resolveController(): { ctrl: KeypadController } | { refusal: ActionResult } {
    const open = this.deps.listControllers();
    const wanted = this.config.port;
    if (wanted) {
      const match = open.find((entry) => entry.port === wanted);
      return match
        ? { ctrl: match.controller }
        : { refusal: { ok: false, code: 'no-controller', message: `The port ${wanted} is not open` } };
    }
    if (open.length === 1) {
      return { ctrl: open[0].controller };
    }
    const code: KeypadRefusal = open.length === 0 ? 'no-controller' : 'ambiguous-controller';
    const message = open.length === 0
      ? 'No serial port is open'
      : 'Several serial ports are open: set keypad.port';
    return { refusal: { ok: false, code, message } };
  }

  private execute(action: string, key: number): ActionResult {
    // Keypad-internal actions work without a machine
    switch (action) {
    case 'step:next':
    case 'step:prev': {
      const count = this.config.steps.length;
      this.stepIndex = (this.stepIndex + (action === 'step:next' ? 1 : count - 1)) % count;
      return { ok: true };
    }
    case 'mode:toggle':
      this.mode = this.mode === 'step' ? 'continuous' : 'step';
      return { ok: true };
    default:
    }

    const resolved = this.resolveController();
    if ('refusal' in resolved) {
      return resolved.refusal;
    }
    const { ctrl } = resolved;

    const axis = AXIS_ACTION.exec(action);
    if (axis) {
      const direction = axis[2] === '+' ? 1 : -1;
      return this.mode === 'continuous'
        ? this.startHold(ctrl, key, axis[1] as 'x' | 'y' | 'z', direction)
        : this.stepJog(ctrl, axis[1] as 'x' | 'y' | 'z', direction);
    }

    const box: { failure: string | null } = { failure: null };
    const result = runControllerAction(action, ctrl, (message) => {
      box.failure = message;
    });
    return box.failure ? { ok: false, code: 'error', message: box.failure } : result;
  }

  private stepJog(ctrl: KeypadController, axis: 'x' | 'y' | 'z', direction: 1 | -1): ActionResult {
    const allowed = checkJog(ctrl);
    if (!allowed.ok) {
      return allowed;
    }
    // Through the `gcode` command: the feeder serializes the lines and the server rejects them while a program runs
    ctrl.command('gcode', stepJogLine(axis, direction, this.config.steps[this.stepIndex], this.config.feedrate));
    return { ok: true };
  }

  // ---- continuous jog (dead-man) ------------------------------------------------------------------------

  private startHold(ctrl: KeypadController, key: number, axis: 'x' | 'y' | 'z', direction: 1 | -1): ActionResult {
    if (this.hold) {
      return { ok: true }; // unreachable through handleKey (a press while holding is a panic stop)
    }
    if (typeof ctrl.clientCommand !== 'function') {
      return { ok: false, code: 'unsupported', message: 'Continuous jogging needs a Grbl controller' };
    }
    const allowed = checkJog(ctrl);
    if (!allowed.ok) {
      return allowed;
    }
    // Unlike a step jog, a hold never chains onto a motion that is still running (a stopping jog included)
    if (String(ctrl.state?.status?.activeState ?? '') === 'Jog') {
      return { ok: false, code: 'not-idle', message: 'The machine is still jogging' };
    }

    const now = this.now();
    const hold: Hold = {
      key, ctrl, id: null, released: false, startedAt: now, lastLive: now, timer: null,
    };
    this.hold = hold;
    log.info(`Keypad jog start: ${axis.toUpperCase()}${direction > 0 ? '+' : '-'} at ${this.config.feedrate} mm/min (key ${keyName(key)})`);
    let result: ActionResult = { ok: true };
    // The very code path of a client: jog:start / jog:heartbeat / jog:cancel with the server's dead-man switch
    ctrl.clientCommand(KEYPAD_ORIGIN, 'jog:start', { axes: { [axis]: direction }, feedrate: this.config.feedrate }, (err?: { code?: string; message?: string } | null, session?: { id: string }) => {
      if (err || !session) {
        result = {
          ok: false,
          code: err && err.code && JOG_BUSY_CODES.has(err.code) ? 'not-idle' : 'error',
          message: (err && err.message) || 'The jog was refused',
        };
        if (this.hold === hold) {
          this.hold = null;
        }
        return;
      }
      hold.id = session.id;
      if (hold.released || this.hold !== hold) {
        this.sendCancel(hold);
      }
    });
    if (this.hold === hold && hold.id !== null) {
      hold.timer = setInterval(() => this.beat(hold), this.deps.heartbeatMs ?? HEARTBEAT_MS);
    }
    return result;
  }

  private beat(hold: Hold): void {
    if (this.hold !== hold) {
      return;
    }
    const age = this.now() - hold.startedAt;
    if (age > MAX_HOLD_MS) {
      this.cancelHold('max-hold');
      return;
    }
    if (this.deviceRepeats && this.now() - hold.lastLive > REPEAT_STALE_MS) {
      this.cancelHold('no-repeat');
      return;
    }
    try {
      hold.ctrl.clientCommand?.(KEYPAD_ORIGIN, 'jog:heartbeat', { id: hold.id });
    } catch (err) {
      log.warn(`Keypad heartbeat failed: ${(err as Error).message}`);
    }
  }

  private sendCancel(hold: Hold): void {
    if (hold.id === null) {
      return;
    }
    try {
      hold.ctrl.clientCommand?.(KEYPAD_ORIGIN, 'jog:cancel', { id: hold.id }, () => {});
    } catch (err) {
      log.warn(`Keypad jog cancel failed: ${(err as Error).message}`);
    }
  }

  private cancelHold(reason: string): void {
    const hold = this.hold;
    if (!hold) {
      return;
    }
    this.hold = null;
    hold.released = true;
    if (hold.timer) {
      clearInterval(hold.timer);
    }
    log.info(`Keypad jog stop: ${reason} (held ${this.now() - hold.startedAt} ms)`);
    this.sendCancel(hold);
  }

  // ---- learn --------------------------------------------------------------------------------------------

  /** Resolves with the next key press (which triggers no action). `owner` ties the request to a socket. */
  learn(owner: string | null = null): Promise<KeypadLearnResult> {
    if (!this.connected) {
      return Promise.reject(wireError('ERR_KEYPAD_NOT_CONNECTED', 'The keypad is not connected'));
    }
    this.cancelLearn('ERR_KEYPAD_LEARN_CANCELLED', 'Another learn request replaced this one');
    this.cancelHold('learn');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.cancelLearn('ERR_KEYPAD_LEARN_TIMEOUT', 'No key was pressed');
      }, LEARN_TIMEOUT_MS);
      timer.unref?.();
      this.learning = { owner, resolve, reject, timer };
      this.publish();
    });
  }

  /** Ends a pending learn. With `owner` only when it is that socket's request. */
  cancelLearn(code = 'ERR_KEYPAD_LEARN_CANCELLED', message = 'Learn cancelled', owner?: string): void {
    const pending = this.learning;
    if (!pending || (owner !== undefined && pending.owner !== owner)) {
      return;
    }
    this.learning = null;
    clearTimeout(pending.timer);
    pending.reject(wireError(code, message));
    this.publish();
  }

  private finishLearn(result: KeypadLearnResult): void {
    const pending = this.learning;
    if (!pending) {
      return;
    }
    this.learning = null;
    clearTimeout(pending.timer);
    pending.resolve(result);
    this.publish();
  }

  // ---- status -------------------------------------------------------------------------------------------

  private publish(): void {
    this.deps.publish(this.getStatus());
  }
}

export default KeypadService;
