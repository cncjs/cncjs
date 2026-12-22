/* eslint-env jest */
import { EV_KEY, EventDecoder, KEY_PRESS, KEY_RELEASE, KEY_REPEAT, encodeKeyEvent, inputEventSize } from '../evdev';

const EV_SYN = 0;
const EV_MSC = 4;

describe('inputEventSize', () => {
  it.each([
    ['arm64', 24], ['x64', 24], ['ppc64', 24], ['riscv64', 24],
    ['arm', 16], ['ia32', 16],
  ])('%s -> %i bytes', (arch, size) => {
    expect(inputEventSize(arch)).toBe(size);
  });

  it('defaults to the arch of this process', () => {
    expect([16, 24]).toContain(inputEventSize());
  });
});

describe.each([24, 16])('EventDecoder with %i byte records', (size) => {
  const key = (code: number, value: number) => encodeKeyEvent(code, value, size);
  const syn = () => encodeKeyEvent(0, 0, size, EV_SYN);

  it('decodes press, release and autorepeat of KEY_KP6 (77)', () => {
    const decoder = new EventDecoder(size);
    const events = decoder.push(Buffer.concat([
      key(77, KEY_PRESS), syn(), key(77, KEY_REPEAT), syn(), key(77, KEY_RELEASE), syn(),
    ]));
    expect(events).toEqual([
      { code: 77, value: KEY_PRESS },
      { code: 77, value: KEY_REPEAT },
      { code: 77, value: KEY_RELEASE },
    ]);
  });

  it('drops non-key events and unknown key values', () => {
    const decoder = new EventDecoder(size);
    const events = decoder.push(Buffer.concat([
      encodeKeyEvent(4, 458776, size, EV_MSC), // scan code
      key(30, 7), // not a press/release/repeat
      key(30, KEY_PRESS),
    ]));
    expect(events).toEqual([{ code: 30, value: KEY_PRESS }]);
  });

  it('reassembles a record that is split over chunks, at every byte offset', () => {
    const stream = Buffer.concat([key(72, KEY_PRESS), syn(), key(72, KEY_RELEASE), syn()]);
    for (let cut = 1; cut < stream.length; cut += 1) {
      const decoder = new EventDecoder(size);
      const events = [...decoder.push(stream.subarray(0, cut)), ...decoder.push(stream.subarray(cut))];
      expect(events).toEqual([{ code: 72, value: KEY_PRESS }, { code: 72, value: KEY_RELEASE }]);
    }
  });

  it('forgets a partial record on reset', () => {
    const decoder = new EventDecoder(size);
    expect(decoder.push(key(72, KEY_PRESS).subarray(0, 5))).toEqual([]);
    decoder.reset();
    expect(decoder.push(key(80, KEY_PRESS))).toEqual([{ code: 80, value: KEY_PRESS }]);
  });

  it('reads the fields at the documented offsets', () => {
    const raw = Buffer.alloc(size);
    raw.writeUInt16LE(EV_KEY, size - 8);
    raw.writeUInt16LE(0x1234, size - 6);
    raw.writeInt32LE(1, size - 4);
    expect(new EventDecoder(size).push(raw)).toEqual([{ code: 0x1234, value: 1 }]);
  });
});

it('rejects a record size that no platform uses', () => {
  expect(() => new EventDecoder(20)).toThrow(RangeError);
});
