/* eslint-env jest */
// The keypad service against a real GrblController (fake serial transport): a key press must end up as the
// same bytes on the wire that a client's jog:start / heartbeat / cancel would produce.
import { EventEmitter } from 'events';
import type { Readable } from 'stream';
import { keyCode } from '@cncjs-next/shared/keypad';
import KeypadService, { type KeypadDeps } from '../KeypadService';
import { encodeKeyEvent } from '../evdev';
import {
  createHarness,
  destroyHarness,
  startClock,
  stopClock,
  advance,
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore the Grbl test helpers are plain JavaScript
} from '../../../controllers/Grbl/__tests__/helpers/grblHarness';

jest.mock('../../../lib/logger', () => require('../../../controllers/Grbl/__tests__/helpers/silentLogger'));

class FakeDevice extends EventEmitter {
  destroy() {}

  key(name: string, value: number) {
    this.emit('data', encodeKeyEvent(keyCode(name) as number, value));
  }
}

let h: any;
let device: FakeDevice;
let service: KeypadService;

const setup = async (config: Record<string, unknown>) => {
  h = await createHarness({ ready: true });
  h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
  await h.tick(1);
  h.takeWire();

  const deps: KeypadDeps = {
    platform: 'linux',
    arch: process.arch,
    getConfig: () => config,
    listDevices: async () => [{ path: '/dev/input/by-id/usb-T-event-kbd', name: 'Test', kind: 'kbd' }],
    openDevice: () => {
      device = new FakeDevice();
      return device as unknown as Readable;
    },
    listControllers: () => [{ port: '/dev/ttyFAKE', controller: h.controller }],
    publish: () => {},
  };
  service = new KeypadService(deps);
  service.start();
  await advance(0);
  device.emit('open');
};

beforeEach(() => {
  startClock();
});

afterEach(() => {
  service.stop();
  destroyHarness(h);
  stopClock();
});

const cancels = (wire: string[]) => wire.filter((w) => w === '\x85').length;

describe('step mode', () => {
  it('KEY_KP6 sends one cancellable $J line to the machine', async () => {
    await setup({ enabled: true });
    device.key('KEY_KP6', 1);
    device.key('KEY_KP6', 0);
    expect(h.takeWire()).toEqual(['$J=G91 G21 X1 F1000\n']);
  });
});

describe('continuous mode', () => {
  it('KEY_KP6 held: short $J segments, heartbeats keep it alive, the release sends the jog cancel and G4P0', async () => {
    await setup({ enabled: true, mode: 'continuous', feedrate: 800 });
    device.key('KEY_KP6', 1);
    // 800 mm/min = 13.3 mm/s: 0.8 mm per 60 ms segment (the old code queued one 1000 mm line)
    expect(h.takeWire()).toEqual(['$J=G91 G21 X0.8 F800\n']);
    expect(h.controller.jog.isActive()).toBe(true);

    // 1.5 s held: the 300 ms watchdog would have fired without the keypad's heartbeats
    for (let t = 0; t < 1500; t += 100) {
      // eslint-disable-next-line no-await-in-loop
      await advance(100);
      h.receive('<Jog|MPos:0.000,0.000,0.000|FS:0,0>');
    }
    const wire = h.takeWire();
    expect(cancels(wire)).toBe(0);
    expect(Math.max(...wire.filter((w: string) => w.startsWith('$J=')).map((w: string) => Number(/X(-?[\d.]+)/.exec(w)?.[1])))).toBeLessThanOrEqual(0.8);
    expect(h.controller.jog.isActive()).toBe(true);

    device.key('KEY_KP6', 0);
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    expect(h.controller.jog.isActive()).toBe(false);
  });

  it('panic: a second key press stops the jog, and no new hold starts before the G4P0 ok', async () => {
    await setup({ enabled: true, mode: 'continuous', feedrate: 800 });
    device.key('KEY_KP6', 1);
    h.takeWire();
    device.key('KEY_KP5', 1);
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    device.key('KEY_KP5', 0);
    device.key('KEY_KP6', 0);
    device.key('KEY_KP6', 1);
    expect(h.takeWire()).toEqual([]); // still stopping
    expect(h.controller.jog.isActive()).toBe(false);
    h.receive('ok');
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    await advance(40);
    await h.tick(1);
    h.takeWire();
    device.key('KEY_KP6', 0);
    device.key('KEY_KP6', 1);
    expect(h.takeWire()).toEqual(['$J=G91 G21 X0.8 F800\n']);
  });

  it('a lost device cancels the jog at once', async () => {
    await setup({ enabled: true, mode: 'continuous' });
    device.key('KEY_KP8', 1);
    h.takeWire();
    device.emit('error', Object.assign(new Error('read ENODEV'), { code: 'ENODEV' }));
    expect(cancels(h.takeWire())).toBe(1);
    expect(h.controller.jog.isActive()).toBe(false);
  });

  it('does not jog while the machine is in Alarm', async () => {
    await setup({ enabled: true, mode: 'continuous' });
    h.receive('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    h.takeWire();
    device.key('KEY_KP6', 1);
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.jog.isActive()).toBe(false);
  });
});

describe('while a program runs', () => {
  it('writes nothing for jog, zero or go-to, but lets feed hold through', async () => {
    await setup({ enabled: true });
    h.controller.workflow.start();
    h.takeWire();
    ['KEY_KP6', 'KEY_KP1', 'KEY_KP7'].forEach((name) => {
      device.key(name, 1);
      device.key(name, 0);
    });
    expect(h.takeWire()).toEqual([]);

    device.key('KEY_KP0', 1);
    expect(h.takeWire()).toEqual(['!']);
  });
});

describe('zeroing and go to zero', () => {
  it('sends G10 L20 for the active WCS and a work-coordinate G0', async () => {
    await setup({ enabled: true });
    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
    await h.tick(1);
    h.takeWire();
    device.key('KEY_KP1', 1);
    expect(h.takeWire()).toEqual(['G10 L20 P1 X0 Y0 Z0\n']);
    device.key('KEY_KP7', 1);
    // The feeder writes one line at a time; every ok lets the next one (also the controller's own $G) out
    const wire: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      h.receive('ok');
      // eslint-disable-next-line no-await-in-loop
      await h.tick(1);
      wire.push(...h.takeWire());
    }
    expect(wire).toContain('G0 X0 Y0\n');
  });
});
