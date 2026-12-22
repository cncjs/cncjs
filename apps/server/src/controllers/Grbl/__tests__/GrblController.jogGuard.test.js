/* eslint-env jest */
// B17.1: every `$J=` line that reaches the machine through the feeder (tablet/desktop step jogs, the keypad,
// the console, macros) stays inside the travel, for positive and negative machine space.
import {
  createHarness, destroyHarness, startClock, stopClock,
} from './helpers/grblHarness';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

let h;

beforeEach(() => {
  startClock();
});

afterEach(() => {
  destroyHarness(h);
  h = null;
  jest.restoreAllMocks();
  stopClock();
});

const USER = ['$20=0', '$22=1', '$130=1500', '$131=1500', '$132=300', '$133=280'];

const ready = async (status, lines) => {
  h = await createHarness({ ready: true });
  lines.forEach(line => h.receive(line));
  h.receive(status);
  await h.tick(1);
  h.takeWire();
};

const send = (line) => {
  h.controller.command('gcode', line);
  return h.takeWire();
};

describe('positive machine space (the user\'s machine, soft limits off)', () => {
  beforeEach(async () => {
    await ready('<Idle|MPos:189.362,37.590,2.537|FS:0,0>', USER);
  });

  it('scales a - jog on Y that would pass zero', () => {
    expect(send('$J=G91 G21 Y-100 F1000')).toEqual(['$J=G91 G21 Y-37.49 F1000\n']);
  });

  it('limits Z downwards to 2.437 mm', () => {
    expect(send('$J=G91 G21 Z-10 F300')).toEqual(['$J=G91 G21 Z-2.437 F300\n']);
  });

  it('lets a + jog on X through untouched', () => {
    expect(send('$J=G91 G21 X5 F1000')).toEqual(['$J=G91 G21 X5 F1000\n']);
  });

  it('keeps the direction of a diagonal jog when one axis runs out of room', () => {
    expect(send('$J=G91 G21 X-300 Y-100 F1000')).toEqual(['$J=G91 G21 X-112.47 Y-37.49 F1000\n']);
  });

  it('turns an absolute jog (G90, work = machine here) into a clamped relative one', () => {
    expect(send('$J=G90 G21 Y-5 F1000')).toEqual(['$J=G91 G21 Y-37.49 F1000\n']);
  });

  it('applies the inch word of the line', () => {
    // -10 in = -254 mm on Y, room 37.49 mm, F40 in/min = 1016 mm/min
    expect(send('$J=G91 G20 Y-10 F40')).toEqual(['$J=G91 G21 Y-37.49 F1016\n']);
  });

  it('a limit on the A axis is respected as well ($133)', () => {
    h.receive('<Idle|MPos:189.362,37.590,2.537,270.000|FS:0,0>');
    expect(send('$J=G91 G21 A50 F500')).toEqual(['$J=G91 G21 A9.9 F500\n']);
  });
});

describe('the end of the travel', () => {
  it('drops a jog without room, tells the console and does not block the feeder', async () => {
    await ready('<Idle|MPos:0.000,1499.950,0.000|FS:0,0>', USER);
    const before = h.socket.events.length;
    expect(send('$J=G91 G21 Y5 F1000')).toEqual([]);
    expect(h.socket.events.slice(before).some(([name, text]) => name === 'serialport:read' && /Jog refused/.test(text))).toBe(true);
    expect(h.controller.feeder.isPending()).toBe(false);
    expect(send('G0 X1')).toEqual(['G0 X1\n']);
  });
});

describe('negative machine space (stock Grbl, soft limits on)', () => {
  beforeEach(async () => {
    await ready('<Idle|MPos:-50.000,-20.000,-5.000|FS:0,0>', ['$20=1', '$130=200', '$131=300', '$132=80']);
  });

  it('clamps + at zero and - at -travel', () => {
    expect(send('$J=G91 G21 Y100 F600')).toEqual(['$J=G91 G21 Y19.9 F600\n']);
    h.receive('ok');
    expect(send('$J=G91 G21 Y-1000 F600')).toEqual(['$J=G91 G21 Y-279.9 F600\n']);
  });
});

describe('machines without an envelope', () => {
  it('passes jog lines through (no homing, no soft limits)', async () => {
    await ready('<Idle|MPos:0.000,0.000,0.000|FS:0,0>', []);
    expect(send('$J=G91 G21 Y-100 F1000')).toEqual(['$J=G91 G21 Y-100 F1000\n']);
  });

  it('leaves non-jog lines alone', async () => {
    await ready('<Idle|MPos:189.362,37.590,2.537|FS:0,0>', USER);
    expect(send('G91 G0 Y-100')).toEqual(['G91 G0 Y-100\n']);
  });
});
