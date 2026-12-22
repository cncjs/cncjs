/**
 * Client side of the jog dead-man switch (PLAN 5C.1): one hold = one `jog:start` + a heartbeat on every hold tick
 * + one cancel. No React here, so the timing rules are unit tested with a fake clock.
 *
 * The server answers `jog:start` with a session id, which can arrive after the finger is already up: then the
 * session is cancelled as soon as the id is known, and a plain `jogCancel` goes out at release (the server handles
 * both in order after the start, so the machine stops in every case).
 */
import type { Ack, JogStartParams, JogStartResult } from '@cncjs-next/shared/protocol';
import { WATCHDOG_MS } from './jogLogic';

export interface JogTransport {
  jogStart(params: JogStartParams, ack?: Ack<JogStartResult>): void;
  jogHeartbeat(id: string): void;
  jogCancelSession(id: string): void;
  jogCancel(): void;
}

type Phase = 'idle' | 'pending' | 'running';

export interface ServerError { code?: string; message?: string }

export class ContinuousJog {
  private phase: Phase = 'idle';

  private id: string | null = null;

  /** Increases with every start, so a late ack of an older hold is recognised. */
  private generation = 0;

  private lastTick = 0;

  private readonly transport: JogTransport;

  private readonly onRefused: (error: ServerError) => void;

  private readonly now: () => number;

  constructor(transport: JogTransport, onRefused?: (error: ServerError) => void, now?: () => number) {
    this.transport = transport;
    this.onRefused = onRefused || (() => undefined);
    this.now = now || Date.now;
  }

  get active(): boolean {
    return this.phase !== 'idle';
  }

  start(params: JogStartParams): void {
    if (this.active) {
      this.end();
    }
    this.generation += 1;
    const generation = this.generation;
    this.phase = 'pending';
    this.id = null;
    this.lastTick = this.now();
    this.transport.jogStart(params, (error, result) => this.acknowledged(generation, error, result));
  }

  private acknowledged(generation: number, error: unknown, result?: JogStartResult): void {
    if (generation !== this.generation) {
      return; // a newer hold owns the server session; the server already replaced this one
    }
    if (error || !result || typeof result.id !== 'string') {
      this.phase = 'idle';
      this.onRefused((error && typeof error === 'object' ? error : {}) as ServerError);
      return;
    }
    if (this.phase === 'idle') {
      // Released before the id arrived: the plain jogCancel may not have covered a session registered later
      this.transport.jogCancelSession(result.id);
      return;
    }
    this.phase = 'running';
    this.id = result.id;
    this.transport.jogHeartbeat(result.id);
  }

  /** Hold repeat tick (every CONTINUOUS_REPEAT_MS): heartbeat, and the local watchdog for a throttled tab. */
  tick(): void {
    if (!this.active) {
      return;
    }
    const now = this.now();
    const late = now - this.lastTick > WATCHDOG_MS;
    this.lastTick = now;
    if (late) {
      this.end();
      return;
    }
    if (this.id !== null) {
      this.transport.jogHeartbeat(this.id);
    }
  }

  /** The one place a hold ends (release, lost pointer, hidden page, unmount, watchdog). Idempotent. */
  end(): void {
    if (!this.active) {
      return;
    }
    const { id } = this;
    this.phase = 'idle';
    this.id = null;
    if (id !== null) {
      this.transport.jogCancelSession(id);
    } else {
      this.transport.jogCancel();
    }
  }
}
