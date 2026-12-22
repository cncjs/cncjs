import { type KeyValueStorage, getBrowserStorage, readItem, writeItem } from '../storage';

export const SIM_SPEEDS = [1, 2, 5, 10, 25, 50, 100] as const;
export type SimSpeed = typeof SIM_SPEEDS[number];

export const DEFAULT_SIM_SPEED: SimSpeed = 1;

export const isSimSpeed = (value: number): value is SimSpeed => (SIM_SPEEDS as readonly number[]).includes(value);

/** The speed stored under `key` (per browser); anything unknown, or a blocked storage, gives 1x. */
export const readSimSpeed = (key: string, storage: KeyValueStorage | null = getBrowserStorage()): SimSpeed => {
  const value = Number(readItem(storage, key));
  return isSimSpeed(value) ? value : DEFAULT_SIM_SPEED;
};

export const writeSimSpeed = (key: string, speed: SimSpeed, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, key, String(speed));
};

/**
 * The simulation clock: program seconds that advance with wall clock time times the speed while playing.
 * Pure: the caller passes `now` (milliseconds, e.g. `performance.now()`), so tests control time.
 */
export class PlaybackClock {
  private position = 0;

  private anchor = 0;

  private running = false;

  private rate: number;

  private length: number;

  constructor(total: number, speed: number = DEFAULT_SIM_SPEED) {
    this.length = Math.max(0, total);
    this.rate = speed;
  }

  get total(): number {
    return this.length;
  }

  get speed(): number {
    return this.rate;
  }

  get playing(): boolean {
    return this.running;
  }

  /** Program seconds at `now`; playing past the end stops at the end. */
  read(now: number): number {
    if (this.running) {
      const next = this.position + ((now - this.anchor) / 1000) * this.rate;
      this.anchor = now;
      if (next >= this.length) {
        this.position = this.length;
        this.running = false;
      } else {
        this.position = next;
      }
    }
    return this.position;
  }

  get ended(): boolean {
    return !this.running && this.length > 0 && this.position >= this.length;
  }

  /** Starts (from the beginning when the program had ended). */
  play(now: number): void {
    if (this.length <= 0) {
      return;
    }
    if (this.position >= this.length) {
      this.position = 0;
    }
    this.anchor = now;
    this.running = true;
  }

  pause(now: number): void {
    this.read(now);
    this.running = false;
  }

  /** Changes the speed without a jump in the position. */
  setSpeed(speed: number, now: number): void {
    this.read(now);
    this.rate = speed;
  }

  /** Jumps to `seconds` (clamped); keeps playing when it was playing, unless that is the end. */
  seek(seconds: number, now: number): void {
    this.position = Math.max(0, Math.min(this.length, Number.isFinite(seconds) ? seconds : 0));
    this.anchor = now;
    if (this.position >= this.length) {
      this.running = false;
    }
  }

  /** Back to the start, paused. */
  reset(): void {
    this.position = 0;
    this.running = false;
  }
}
