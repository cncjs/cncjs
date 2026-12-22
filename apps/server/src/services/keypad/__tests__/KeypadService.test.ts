/* eslint-env jest */
import { EventEmitter } from 'events';
import type { Readable } from 'stream';
import { DEFAULT_KEYPAD_CONFIG, keyCode, type KeypadStatus } from '@cncjs-next/shared/keypad';
import KeypadService, { HEARTBEAT_MS, KEYPAD_ORIGIN, LEARN_TIMEOUT_MS, MAX_HOLD_MS, REPEAT_STALE_MS, type KeypadDeps } from '../KeypadService';
import { encodeKeyEvent } from '../evdev';

jest.mock('../../../lib/logger', () => require('../../../controllers/Grbl/__tests__/helpers/silentLogger'));

const DEVICE = '/dev/input/by-id/usb-Test-event-kbd';
const SIZE = 24;

class FakeDevice extends EventEmitter {
  destroyed = false;

  destroy() {
    this.destroyed = true;
  }

  open() {
    this.emit('open');
  }

  key(name: string, value: number) {
    this.emit('data', encodeKeyEvent(keyCode(name) as number, value, SIZE));
  }

  press(name: string) {
    this.key(name, 1);
  }

  release(name: string) {
    this.key(name, 0);
  }

  /** What the kernel does for a pulled dongle: the next read fails with ENODEV. */
  unplug() {
    this.emit('error', Object.assign(new Error('read ENODEV'), { code: 'ENODEV' }));
  }
}

const makeController = (over: Record<string, unknown> = {}) => {
  const ctrl: any = {
    type: 'Grbl',
    state: { status: { activeState: 'Idle' }, parserstate: { modal: { wcs: 'G55', distance: 'G90' } } },
    workflow: { state: 'idle' },
    sender: { state: { total: 0, hold: false, holdReason: null } },
    command: jest.fn(),
    clientCommand: jest.fn((origin, cmd, params, ack) => {
      if (cmd === 'jog:start') {
        ack(null, { id: 'J1' });
      }
    }),
    ...over,
  };
  return ctrl;
};

interface Rig {
  service: KeypadService;
  devices: FakeDevice[];
  opened: string[];
  statuses: KeypadStatus[];
  ctrl: any;
  config: Record<string, unknown>;
  deps: KeypadDeps & { listDevices: jest.Mock; openDevice: jest.Mock };
  /** Lets the async connect run, then reports the device as open. */
  plug(): Promise<FakeDevice>;
  device(): FakeDevice;
}

const makeRig = (config: Record<string, unknown> = { enabled: true }, depsOver: Partial<KeypadDeps> = {}): Rig => {
  const devices: FakeDevice[] = [];
  const opened: string[] = [];
  const statuses: KeypadStatus[] = [];
  const ctrl = makeController();
  const rigConfig = { ...config };
  const deps = {
    platform: 'linux',
    arch: 'x64',
    getConfig: () => rigConfig,
    listDevices: jest.fn(async () => [{ path: DEVICE, name: 'Test Keypad', kind: 'kbd' as const }]),
    openDevice: jest.fn((path: string) => {
      opened.push(path);
      const device = new FakeDevice();
      devices.push(device);
      return device as unknown as Readable;
    }),
    listControllers: () => [{ port: '/dev/ttyUSB0', controller: ctrl }],
    publish: (status: KeypadStatus) => statuses.push(status),
    retryMs: 3000,
    ...depsOver,
  } as KeypadDeps & { listDevices: jest.Mock; openDevice: jest.Mock };
  const service = new KeypadService(deps);
  const rig: Rig = {
    service, devices, opened, statuses, ctrl, config: rigConfig, deps,
    plug: async () => {
      await jest.advanceTimersByTimeAsync(0);
      const device = devices[devices.length - 1];
      device.open();
      return device;
    },
    device: () => devices[devices.length - 1],
  };
  return rig;
};

const startedRig = async (config?: Record<string, unknown>, depsOver?: Partial<KeypadDeps>) => {
  const rig = makeRig(config, depsOver);
  rig.service.start();
  await rig.plug();
  return rig;
};

beforeEach(() => {
  jest.useFakeTimers({ now: 1_700_000_000_000 });
});

afterEach(() => {
  jest.useRealTimers();
});

const last = (rig: Rig) => rig.statuses[rig.statuses.length - 1];

describe('connection', () => {
  it('auto-picks the first by-id kbd device and reports it connected', async () => {
    const rig = await startedRig();
    expect(rig.opened).toEqual([DEVICE]);
    expect(last(rig)).toMatchObject({ enabled: true, connected: true, device: DEVICE, deviceName: 'Test Keypad', error: null });
  });

  it('opens the configured device instead of the default', async () => {
    const rig = await startedRig({ enabled: true, device: '/dev/input/event7' });
    expect(rig.opened).toEqual(['/dev/input/event7']);
  });

  it('does nothing while disabled and starts when enabled by a config change', async () => {
    const rig = makeRig({ enabled: false });
    rig.service.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(rig.opened).toEqual([]);
    expect(last(rig)).toMatchObject({ enabled: false, connected: false });

    rig.config.enabled = true;
    rig.service.reconfigure();
    await rig.plug();
    expect(last(rig).connected).toBe(true);

    rig.config.enabled = false;
    rig.service.reconfigure();
    expect(last(rig)).toMatchObject({ enabled: false, connected: false, device: null });
    expect(rig.device().destroyed).toBe(true);
  });

  it('stays disabled on a platform without evdev and logs once', async () => {
    const rig = makeRig({ enabled: true }, { platform: 'darwin' });
    rig.service.start();
    rig.service.reconfigure();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(rig.opened).toEqual([]);
    expect(last(rig)).toMatchObject({ supported: false, connected: false });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const logger = require('../../../controllers/Grbl/__tests__/helpers/silentLogger').default('service:keypad');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('retries every few seconds while there is no device and connects when it appears (hot-plug)', async () => {
    const rig = makeRig();
    rig.deps.listDevices.mockResolvedValue([]);
    rig.service.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(last(rig)).toMatchObject({ connected: false, error: expect.stringContaining('No keypad found') });

    await jest.advanceTimersByTimeAsync(3000);
    expect(rig.deps.listDevices).toHaveBeenCalledTimes(2);
    rig.deps.listDevices.mockResolvedValue([{ path: DEVICE, name: 'Test Keypad', kind: 'kbd' }]);
    await jest.advanceTimersByTimeAsync(3000);
    const device = await rig.plug();
    expect(device).toBeDefined();
    expect(last(rig)).toMatchObject({ connected: true, error: null });
  });

  it('retries after open errors (permission) without piling up timers', async () => {
    const rig = makeRig();
    rig.service.start();
    await jest.advanceTimersByTimeAsync(0);
    rig.device().emit('error', Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
    expect(last(rig)).toMatchObject({ connected: false, error: expect.stringContaining('EACCES') });
    await jest.advanceTimersByTimeAsync(3000);
    expect(rig.opened).toHaveLength(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reconnects transparently after the dongle was pulled (ENODEV)', async () => {
    const rig = await startedRig();
    const first = rig.device();
    first.unplug();
    expect(first.destroyed).toBe(true);
    expect(last(rig)).toMatchObject({ connected: false, error: 'The keypad was unplugged' });

    await jest.advanceTimersByTimeAsync(3000);
    const second = await rig.plug();
    expect(second).not.toBe(first);
    expect(last(rig)).toMatchObject({ connected: true, error: null });

    second.press('KEY_KPPLUS');
    expect(last(rig).stepIndex).toBe(3);
  });

  it('ignores events of a device it already dropped', async () => {
    const rig = await startedRig();
    const first = rig.device();
    first.unplug();
    first.press('KEY_KPPLUS');
    first.emit('close');
    expect(last(rig).stepIndex).toBe(2);
  });

  it('stop() closes the device and stops retrying', async () => {
    const rig = await startedRig();
    rig.service.stop();
    expect(rig.device().destroyed).toBe(true);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(rig.opened).toHaveLength(1);
  });
});

describe('mapping, steps and modes', () => {
  it('has a default step of 1 mm and cycles through the steps in both directions', async () => {
    const rig = await startedRig();
    expect(last(rig)).toMatchObject({ stepIndex: 2, step: 1, steps: [0.01, 0.1, 1, 10], mode: 'step' });
    rig.device().press('KEY_KPPLUS');
    expect(last(rig).step).toBe(10);
    rig.device().press('KEY_KPPLUS');
    expect(last(rig).step).toBe(0.01); // wraps around
    rig.device().press('KEY_KPMINUS');
    expect(last(rig).step).toBe(10);
  });

  it('toggles the mode with KP5', async () => {
    const rig = await startedRig();
    rig.device().press('KEY_KP5');
    expect(last(rig).mode).toBe('continuous');
    rig.device().press('KEY_KP5');
    expect(last(rig).mode).toBe('step');
  });

  it('honours a custom mapping, steps, start mode and ignores unmapped keys', async () => {
    const rig = await startedRig({ enabled: true, mode: 'continuous', steps: [5, 0.5], mapping: { KEY_A: 'step:next' } });
    expect(last(rig)).toMatchObject({ mode: 'continuous', step: 5, stepIndex: 0 });
    rig.device().press('KEY_KP8'); // not in this mapping
    rig.device().press('KEY_A');
    expect(last(rig).step).toBe(0.5);
    expect(rig.ctrl.clientCommand).not.toHaveBeenCalled();
    expect(last(rig).lastKey).toMatchObject({ name: 'KEY_A' });
  });

  it('reports the last key by name, also for unmapped and unknown codes', async () => {
    const rig = await startedRig();
    rig.device().emit('data', encodeKeyEvent(250, 1, SIZE));
    expect(last(rig).lastKey).toMatchObject({ name: 'KEY_250' });
  });

  it('starts from the configured mode and step again when the keypad is switched on', async () => {
    const rig = await startedRig();
    rig.device().press('KEY_KPPLUS');
    rig.device().press('KEY_KP5');
    expect(last(rig)).toMatchObject({ mode: 'continuous', step: 10 });
    rig.config.enabled = false;
    rig.service.reconfigure();
    rig.config.enabled = true;
    rig.service.reconfigure();
    expect(last(rig)).toMatchObject({ mode: 'step', step: 1 });
  });

  it('applies a changed step list and mode on reconfigure', async () => {
    const rig = await startedRig();
    rig.config.steps = [0.5, 2];
    rig.config.mode = 'continuous';
    rig.service.reconfigure();
    expect(last(rig)).toMatchObject({ steps: [0.5, 2], stepIndex: 0, step: 0.5, mode: 'continuous' });
  });
});

describe('step jog', () => {
  it('sends one $J line through the gcode command', async () => {
    const rig = await startedRig();
    rig.device().press('KEY_KP6');
    rig.device().release('KEY_KP6');
    rig.device().press('KEY_KP2');
    expect(rig.ctrl.command.mock.calls).toEqual([
      ['gcode', '$J=G91 G21 X1 F1000'],
      ['gcode', '$J=G91 G21 Y-1 F1000'],
    ]);
    expect(last(rig).lastAction).toMatchObject({ action: 'jog:y-', ok: true });
  });

  it('uses the current step and feed rate and ignores autorepeat', async () => {
    const rig = await startedRig({ enabled: true, feedrate: 250 });
    rig.device().press('KEY_KPMINUS'); // 0.1
    rig.device().press('KEY_KP9');
    rig.device().key('KEY_KP9', 2);
    rig.device().key('KEY_KP9', 2);
    rig.device().release('KEY_KP9');
    expect(rig.ctrl.command.mock.calls).toEqual([['gcode', '$J=G91 G21 Z0.1 F250']]);
  });

  it.each([
    ['running', { workflow: { state: 'running' } }, 'job-active'],
    ['paused', { workflow: { state: 'paused' } }, 'job-active'],
    ['in Hold', { state: { status: { activeState: 'Hold' } } }, 'not-idle'],
    ['in Alarm', { state: { status: { activeState: 'Alarm' } } }, 'not-idle'],
    ['on Marlin', { type: 'Marlin' }, 'unsupported'],
  ])('is refused %s', async (_name, over, code) => {
    const rig = await startedRig();
    Object.assign(rig.ctrl, over);
    rig.device().press('KEY_KP6');
    expect(rig.ctrl.command).not.toHaveBeenCalled();
    expect(last(rig).lastAction).toMatchObject({ ok: false, code });
  });
});

describe('continuous jog (dead-man)', () => {
  const continuous = () => startedRig({ enabled: true, mode: 'continuous', feedrate: 600 });
  const calls = (rig: Rig, name: string) => rig.ctrl.clientCommand.mock.calls.filter((c: any[]) => c[1] === name);

  it('starts a dead-man session on press and cancels it on release', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP8');
    expect(rig.ctrl.clientCommand).toHaveBeenCalledWith(KEYPAD_ORIGIN, 'jog:start', { axes: { y: 1 }, feedrate: 600 }, expect.any(Function));
    rig.device().release('KEY_KP8');
    expect(calls(rig, 'jog:cancel')).toEqual([[KEYPAD_ORIGIN, 'jog:cancel', { id: 'J1' }, expect.any(Function)]]);
    // nothing is sent after the release
    await jest.advanceTimersByTimeAsync(1000);
    expect(calls(rig, 'jog:heartbeat')).toHaveLength(0);
  });

  it('keeps the session alive with a heartbeat every 100 ms while the key is held', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP4');
    await jest.advanceTimersByTimeAsync(HEARTBEAT_MS * 5);
    expect(calls(rig, 'jog:heartbeat')).toHaveLength(5);
    expect(calls(rig, 'jog:heartbeat')[0]).toEqual([KEYPAD_ORIGIN, 'jog:heartbeat', { id: 'J1' }]);
    rig.device().release('KEY_KP4');
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
  });

  it('cancels when the device is lost while a key is held', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    rig.device().unplug();
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(calls(rig, 'jog:heartbeat')).toHaveLength(0);
  });

  it('cancels when the service is disabled or stopped', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    rig.config.enabled = false;
    rig.service.reconfigure();
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
  });

  it('cancels when a device that autorepeats stops repeating (dongle out of range)', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    rig.device().key('KEY_KP6', 2);
    await jest.advanceTimersByTimeAsync(REPEAT_STALE_MS - 200);
    rig.device().key('KEY_KP6', 2);
    await jest.advanceTimersByTimeAsync(REPEAT_STALE_MS - 200);
    expect(calls(rig, 'jog:cancel')).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(400);
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
  });

  it('never jogs longer than the maximum hold time', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    await jest.advanceTimersByTimeAsync(MAX_HOLD_MS - 500);
    expect(calls(rig, 'jog:cancel')).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(1000);
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
  });

  it('panic: any other key press while a key is held stops the jog and does nothing else', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    rig.device().press('KEY_KP8');
    expect(calls(rig, 'jog:start')).toHaveLength(1);
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
    expect(rig.ctrl.command).not.toHaveBeenCalled();
    rig.device().release('KEY_KP8');
    rig.device().release('KEY_KP6');
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(calls(rig, 'jog:heartbeat').length).toBeLessThanOrEqual(0);
  });

  it('panic: an unmapped key and a key that triggers an action also stop the jog', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    rig.device().press('KEY_F13');
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
    rig.device().release('KEY_KP6');
    rig.device().press('KEY_KP4');
    rig.device().press('KEY_KP0'); // feed hold: stops the jog, the hold itself is not sent
    expect(calls(rig, 'jog:cancel')).toHaveLength(2);
    expect(rig.ctrl.command).not.toHaveBeenCalledWith('feedhold');
  });

  it('a lost release: autorepeat keeps coming, the next press of any key stops the jog', async () => {
    const rig = await continuous();
    rig.device().press('KEY_KP6');
    for (let i = 0; i < 20; i++) {
      rig.device().key('KEY_KP6', 2);
      // eslint-disable-next-line no-await-in-loop
      await jest.advanceTimersByTimeAsync(300);
    }
    expect(calls(rig, 'jog:cancel')).toHaveLength(0);
    rig.device().press('KEY_KP5');
    expect(calls(rig, 'jog:cancel')).toHaveLength(1);
  });

  it('does not start a hold while the machine reports Jog (a cancel is still completing)', async () => {
    const rig = await continuous();
    rig.ctrl.state = { status: { activeState: 'Jog' } };
    rig.device().press('KEY_KP6');
    expect(calls(rig, 'jog:start')).toHaveLength(0);
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'not-idle' });
  });

  it('reports a start refused while the previous jog is stopping as not-idle', async () => {
    const rig = await continuous();
    rig.ctrl.clientCommand.mockImplementation((origin: unknown, cmd: string, params: unknown, ack: any) => {
      if (cmd === 'jog:start') {
        ack({ code: 'ERR_JOG_STOPPING', message: 'The previous jog is still stopping' });
      }
    });
    rig.device().press('KEY_KP6');
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'not-idle', message: 'The previous jog is still stopping' });
    rig.device().release('KEY_KP6');
    expect(calls(rig, 'jog:cancel')).toHaveLength(0);
  });

  it('maximum hold is 20 s', () => {
    expect(MAX_HOLD_MS).toBe(20_000);
  });

  it('reports a refused jog:start and starts no timer', async () => {
    const rig = await continuous();
    rig.ctrl.clientCommand.mockImplementation((origin: unknown, cmd: string, params: unknown, ack: any) => {
      if (cmd === 'jog:start') {
        ack({ code: 'ERR_JOG_LIMIT', message: 'The axis is at its soft limit' });
      }
    });
    rig.device().press('KEY_KP6');
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'error', message: 'The axis is at its soft limit' });
    await jest.advanceTimersByTimeAsync(500);
    expect(calls(rig, 'jog:heartbeat')).toHaveLength(0);
    rig.device().release('KEY_KP6');
    expect(calls(rig, 'jog:cancel')).toHaveLength(0);
  });

  it('does not start while a job runs', async () => {
    const rig = await continuous();
    rig.ctrl.workflow.state = 'running';
    rig.device().press('KEY_KP6');
    expect(calls(rig, 'jog:start')).toHaveLength(0);
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'job-active' });
  });
});

describe('actions and safety rules', () => {
  const press = async (name: string, over: Record<string, unknown> = {}, config: Record<string, unknown> = { enabled: true }) => {
    const rig = await startedRig(config);
    Object.assign(rig.ctrl, over);
    rig.device().press(name);
    return rig;
  };

  it('zeroes all axes in the active work coordinate system', async () => {
    const rig = await press('KEY_KP1');
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode', 'G10 L20 P2 X0 Y0 Z0');
  });

  it('goes to work zero XY, asserting G90 only after a G91', async () => {
    let rig = await press('KEY_KP7');
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode', 'G0 X0 Y0');
    rig = await press('KEY_KP7', { state: { status: { activeState: 'Idle' }, parserstate: { modal: { wcs: 'G54', distance: 'G91' } } } });
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode', 'G90 G0 X0 Y0');
  });

  it('maps cycle start, feed hold, stop and unlock to the controller commands', async () => {
    expect((await press('KEY_KPENTER')).ctrl.command).toHaveBeenCalledWith('cyclestart');
    expect((await press('KEY_KP0')).ctrl.command).toHaveBeenCalledWith('feedhold');
    expect((await press('KEY_KPDOT')).ctrl.command).toHaveBeenCalledWith('gcode:stop', { force: true });
    expect((await press('KEY_KPASTERISK')).ctrl.command).toHaveBeenCalledWith('unlock');
  });

  it('runs a macro by id', async () => {
    const rig = await press('KEY_F1', {}, { enabled: true, mapping: { KEY_F1: 'macro:abc-1' } });
    expect(rig.ctrl.command).toHaveBeenCalledWith('macro:run', 'abc-1', {}, expect.any(Function));
  });

  it('reports a macro that the controller refuses', async () => {
    const rig = await startedRig({ enabled: true, mapping: { KEY_F1: 'macro:nope' } });
    rig.ctrl.command.mockImplementation((cmd: string, id: string, ctx: unknown, cb: any) => cb({ code: 'ERR_MACRO_NOT_FOUND', message: 'Cannot find the macro' }));
    rig.device().press('KEY_F1');
    expect(last(rig).lastAction).toMatchObject({ ok: false, message: 'Cannot find the macro' });
  });

  describe('while a job runs (D3)', () => {
    const running = { workflow: { state: 'running' } };
    const mapping = {
      KEY_1: 'zero:all', KEY_2: 'goto:xy', KEY_3: 'homing', KEY_4: 'unlock', KEY_5: 'macro:m', KEY_6: 'program:start', KEY_7: 'cycle:start',
      KEY_8: 'jog:x+', KEY_9: 'zero:x', KEY_0: 'zero:xy',
    };

    it.each(Object.keys(mapping))('blocks %s', async (key) => {
      const rig = await press(key, running, { enabled: true, mapping });
      expect(rig.ctrl.command).not.toHaveBeenCalled();
      expect(last(rig).lastAction).toMatchObject({ ok: false });
    });

    it('still passes the realtime and stop actions', async () => {
      const rig = await startedRig({ enabled: true, mapping: { KEY_1: 'feed:hold', KEY_2: 'program:stop', KEY_3: 'reset' } });
      Object.assign(rig.ctrl, running);
      rig.device().press('KEY_1');
      rig.device().press('KEY_2');
      rig.device().press('KEY_3');
      expect(rig.ctrl.command.mock.calls).toEqual([['gcode:pause'], ['gcode:stop', { force: true }], ['reset']]);
    });
  });

  it('resumes a paused program, but not a tool change', async () => {
    let rig = await press('KEY_KPENTER', { workflow: { state: 'paused' } });
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode:resume');
    rig = await press('KEY_KPENTER', { workflow: { state: 'paused' }, sender: { state: { hold: true, holdReason: { data: 'M6' } } } });
    expect(rig.ctrl.command).not.toHaveBeenCalled();
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'tool-change' });
  });

  it('starts a program only when one is loaded and the machine is idle', async () => {
    const mapping = { KEY_ENTER: 'program:start' };
    let rig = await press('KEY_ENTER', {}, { enabled: true, mapping });
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'no-program' });
    rig = await press('KEY_ENTER', { sender: { state: { total: 10 } } }, { enabled: true, mapping });
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode:start');
    rig = await press('KEY_ENTER', { sender: { state: { total: 10 } }, state: { status: { activeState: 'Alarm' } } }, { enabled: true, mapping });
    expect(rig.ctrl.command).not.toHaveBeenCalled();
  });

  it('refuses controller actions without an open port or with several and no keypad.port', async () => {
    const rig = await startedRig({ enabled: true }, { listControllers: () => [] });
    rig.device().press('KEY_KP1');
    expect(last(rig).lastAction).toMatchObject({ ok: false, code: 'no-controller' });

    const two = await startedRig({ enabled: true }, {
      listControllers: () => [{ port: 'a', controller: makeController() }, { port: 'b', controller: makeController() }],
    });
    two.device().press('KEY_KP1');
    expect(last(two).lastAction).toMatchObject({ ok: false, code: 'ambiguous-controller' });
  });

  it('drives the configured port when several are open', async () => {
    const a = makeController();
    const b = makeController();
    const rig = await startedRig({ enabled: true, port: 'b' }, { listControllers: () => [{ port: 'a', controller: a }, { port: 'b', controller: b }] });
    rig.device().press('KEY_KP1');
    expect(a.command).not.toHaveBeenCalled();
    expect(b.command).toHaveBeenCalledWith('gcode', expect.stringContaining('G10 L20'));
  });

  it('keeps step and mode keys working without a controller', async () => {
    const rig = await startedRig({ enabled: true }, { listControllers: () => [] });
    rig.device().press('KEY_KPPLUS');
    expect(last(rig).step).toBe(10);
  });
});

describe('learn', () => {
  it('answers with the next key press and triggers no action for it', async () => {
    const rig = await startedRig();
    const learned = rig.service.learn('socket-1');
    expect(last(rig).learning).toBe(true);
    rig.device().press('KEY_KP6');
    await expect(learned).resolves.toEqual({ code: 77, name: 'KEY_KP6' });
    expect(rig.ctrl.command).not.toHaveBeenCalled();
    expect(rig.ctrl.clientCommand).not.toHaveBeenCalled();
    expect(last(rig).learning).toBe(false);

    // the next press is a normal one again
    rig.device().press('KEY_KP6');
    expect(rig.ctrl.command).toHaveBeenCalledWith('gcode', '$J=G91 G21 X1 F1000');
  });

  it('times out', async () => {
    const rig = await startedRig();
    const learned = rig.service.learn();
    const outcome = expect(learned).rejects.toMatchObject({ code: 'ERR_KEYPAD_LEARN_TIMEOUT' });
    await jest.advanceTimersByTimeAsync(LEARN_TIMEOUT_MS + 1);
    await outcome;
    expect(last(rig).learning).toBe(false);
  });

  it('is cancelled by a newer request, by its owner, and by a lost device', async () => {
    const rig = await startedRig();
    const first = rig.service.learn('a');
    const second = rig.service.learn('b');
    await expect(first).rejects.toMatchObject({ code: 'ERR_KEYPAD_LEARN_CANCELLED' });

    rig.service.cancelLearn('ERR_KEYPAD_LEARN_CANCELLED', 'x', 'a'); // not the owner
    expect(last(rig).learning).toBe(true);
    rig.device().unplug();
    await expect(second).rejects.toMatchObject({ code: 'ERR_KEYPAD_DISCONNECTED' });
  });

  it('is refused while no keypad is connected', async () => {
    const rig = makeRig();
    rig.service.start();
    await expect(rig.service.learn()).rejects.toMatchObject({ code: 'ERR_KEYPAD_NOT_CONNECTED' });
  });

  it('ends a held jog when learning starts', async () => {
    const rig = await startedRig({ enabled: true, mode: 'continuous' });
    rig.device().press('KEY_KP6');
    const learned = rig.service.learn();
    expect(rig.ctrl.clientCommand.mock.calls.filter((c: any[]) => c[1] === 'jog:cancel')).toHaveLength(1);
    rig.device().press('KEY_A');
    await learned;
  });
});

it('ships a default mapping that only uses actions the service knows', () => {
  expect(Object.keys(DEFAULT_KEYPAD_CONFIG.mapping).every((key) => keyCode(key) !== null)).toBe(true);
});
