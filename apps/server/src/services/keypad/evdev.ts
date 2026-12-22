/**
 * Minimal reader of Linux evdev streams (`/dev/input/event*`), no native module.
 *
 * `struct input_event` is `{ struct timeval time; __u16 type; __u16 code; __s32 value; }`. The timeval is two
 * `long`s, so the record is 24 bytes on 64-bit platforms and 16 bytes on 32-bit ones. The byte order is
 * the one of the CPU (all Raspberry Pi and PC targets are little endian).
 */
import os from 'os';

export const EV_KEY = 1;

export const KEY_RELEASE = 0;
export const KEY_PRESS = 1;
export const KEY_REPEAT = 2;

const SIZE_64_BIT = 24;
const SIZE_32_BIT = 16;
const ARCH_32_BIT = new Set(['arm', 'ia32', 'mips', 'mipsel', 'ppc', 's390']);

/** Size of one `input_event` for a Node.js `process.arch` value. */
export const inputEventSize = (arch: string = process.arch): number => (
  ARCH_32_BIT.has(arch) ? SIZE_32_BIT : SIZE_64_BIT
);

export interface KeyEvent {
  /** Key code (`KEY_KP8` = 72). */
  code: number;
  value: typeof KEY_RELEASE | typeof KEY_PRESS | typeof KEY_REPEAT;
}

const isLittleEndian = os.endianness() === 'LE';

/**
 * Splits a byte stream into `input_event` records (a chunk can end inside a record) and keeps the EV_KEY ones
 * with a press, release or autorepeat value. Everything else (EV_SYN, EV_MSC scan codes, LED events) is dropped.
 */
export class EventDecoder {
  private readonly size: number;

  private readonly timevalSize: number;

  private pending: Buffer = Buffer.alloc(0);

  constructor(size: number = inputEventSize()) {
    if (size !== SIZE_64_BIT && size !== SIZE_32_BIT) {
      throw new RangeError(`Unsupported input_event size: ${size}`);
    }
    this.size = size;
    this.timevalSize = size - 8;
  }

  push(chunk: Buffer): KeyEvent[] {
    const data = this.pending.length > 0 ? Buffer.concat([this.pending, chunk]) : chunk;
    const events: KeyEvent[] = [];
    let offset = 0;
    while (data.length - offset >= this.size) {
      const base = offset + this.timevalSize;
      const type = isLittleEndian ? data.readUInt16LE(base) : data.readUInt16BE(base);
      if (type === EV_KEY) {
        const code = isLittleEndian ? data.readUInt16LE(base + 2) : data.readUInt16BE(base + 2);
        const value = isLittleEndian ? data.readInt32LE(base + 4) : data.readInt32BE(base + 4);
        if (value === KEY_RELEASE || value === KEY_PRESS || value === KEY_REPEAT) {
          events.push({ code, value });
        }
      }
      offset += this.size;
    }
    this.pending = Buffer.from(data.subarray(offset));
    return events;
  }

  /** Forgets a partial record (after a reconnect the stream starts on a record boundary again). */
  reset(): void {
    this.pending = Buffer.alloc(0);
  }
}

/** Builds one record (for tests and for the e2e injection seam) in the byte order of this CPU. */
export const encodeKeyEvent = (code: number, value: number, size: number = inputEventSize(), type: number = EV_KEY): Buffer => {
  const buffer = Buffer.alloc(size);
  const base = size - 8;
  if (isLittleEndian) {
    buffer.writeUInt16LE(type, base);
    buffer.writeUInt16LE(code, base + 2);
    buffer.writeInt32LE(value, base + 4);
  } else {
    buffer.writeUInt16BE(type, base);
    buffer.writeUInt16BE(code, base + 2);
    buffer.writeInt32BE(value, base + 4);
  }
  return buffer;
};
