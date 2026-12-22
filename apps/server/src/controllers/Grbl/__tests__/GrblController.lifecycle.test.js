/* eslint-env jest */
// Characterization tests (plan 2.6.0): serial lifecycle of GrblController.
// They pin today's behaviour so the 2.6 extraction can prove it is preserved.
import logger from '../../../lib/logger';
import {
  FakeSerialConnection,
  GrblController,
  advance,
  createHarness,
  destroyHarness,
  flush,
  startClock,
  stopClock,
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

describe('construction', () => {
  it('requires an engine', () => {
    expect(() => new GrblController(null, {})).toThrow('engine must be specified');
  });

  it('starts the 250 ms tick in the constructor and creates a closed connection', async () => {
    h = await createHarness({ open: false });
    expect(h.controller.queryTimer).not.toBeNull();
    expect(jest.getTimerCount()).toBe(1);
    expect(h.controller.isOpen()).toBeFalsy();
    expect(h.controller.isClose()).toBe(true);
    expect(h.controller.ready).toBe(false);
    expect(h.controller.initialized).toBe(false);
    expect(h.connection.settings).toMatchObject({
      path: '/dev/ttyFAKE',
      baudRate: 115200,
      rtscts: false,
    });
  });

  it('exposes a status snapshot', async () => {
    h = await createHarness({ open: false });
    expect(h.controller.status).toEqual({
      port: '/dev/ttyFAKE',
      baudrate: 115200,
      rtscts: false,
      sockets: ['socket-1'],
      ready: false,
      controller: { type: 'Grbl', settings: {}, state: {} },
      feeder: { hold: false, holdReason: null, queue: 0, pending: false, changed: false },
      sender: expect.objectContaining({ sp: 1, total: 0, sent: 0, received: 0 }),
      workflow: { state: 'idle' },
    });
  });
});

describe('open', () => {
  it('registers listeners, emits serialport:open, broadcasts serialport:change, then calls back', async () => {
    h = await createHarness({ open: false });
    h.socket.clear();

    await h.openPort();

    expect(h.connection.listenerCount('data')).toBe(1);
    expect(h.connection.listenerCount('close')).toBe(1);
    expect(h.connection.listenerCount('error')).toBe(1);
    expect(h.socket.events).toEqual([
      ['serialport:open', { port: '/dev/ttyFAKE', baudrate: 115200, controllerType: 'Grbl', inuse: true, capabilities: ['machine:state', 'jog:start'] }],
    ]);
    expect(h.engine.io.emit).toHaveBeenCalledWith('serialport:change', { port: '/dev/ttyFAKE', inuse: true });
    expect(h.openCallback).toHaveBeenCalledTimes(1);
    expect(h.openCallback).toHaveBeenCalledWith();
    expect(h.controller.isOpen()).toBeTruthy();
    // Nothing is written to the device on open: the init sequence is driven by the device.
    expect(h.wire).toEqual([]);
    expect(h.controller.ready).toBe(false);
  });

  it('does not touch the DTR/RTS lines when no pin option is given', async () => {
    h = await createHarness({ open: false });
    await h.openPort();
    expect(h.connection.port.set).not.toHaveBeenCalled();
  });

  it('sets DTR/RTS (with 100 ms settle delays) before announcing the open', async () => {
    h = await createHarness({ open: false, controllerOptions: { pin: { dtr: false, rts: true } } });
    h.controller.open(h.openCallback);
    await flush();
    expect(h.openCallback).not.toHaveBeenCalled();
    expect(h.connection.port.set).not.toHaveBeenCalled();

    await advance(100);
    expect(h.connection.port.set).toHaveBeenCalledWith({ dtr: false, rts: true });
    expect(h.openCallback).not.toHaveBeenCalled();

    await advance(100);
    expect(h.openCallback).toHaveBeenCalledTimes(1);
    expect(h.socket.names()).toContain('serialport:open');
  });

  it('opens even if setting the control flags fails', async () => {
    h = await createHarness({ open: false, controllerOptions: { pin: { dtr: true } } });
    h.connection.open = (cb) => {
      h.connection.port = { isOpen: true, set: jest.fn(() => Promise.reject(new Error('nope'))) };
      cb();
    };
    h.controller.open(h.openCallback);
    await advance(200);
    expect(h.openCallback).toHaveBeenCalledWith();
    expect(h.socket.names()).toContain('serialport:open');
  });

  it('after opening: stops a running workflow and clears the action values', async () => {
    h = await createHarness({ open: false });
    h.controller.workflow.start();
    h.controller.actionMask.queryStatusReport = true;
    h.controller.actionTime.queryStatusReport = 123;
    h.socket.clear();

    await h.openPort();

    expect(h.controller.workflow.state).toBe('idle');
    expect(h.controller.actionMask.queryStatusReport).toBe(false);
    expect(h.controller.actionTime.queryStatusReport).toBe(0);
    // serialport:open is announced before the stale workflow is stopped
    expect(h.socket.events).toEqual([
      ['serialport:open', { port: '/dev/ttyFAKE', baudrate: 115200, controllerType: 'Grbl', inuse: true, capabilities: ['machine:state', 'jog:start'] }],
      ['workflow:state', 'idle'],
    ]);
  });

  it('B1: unloads a leftover program when the port opens (gcode:unload)', async () => {
    h = await createHarness({ open: false });
    h.controller.sender.load('old.nc', 'G0 X1');
    h.socket.clear();

    await h.openPort();

    expect(h.controller.sender.state.gcode).toBe('');
    expect(h.socket.names()).toContain('gcode:unload');
    expect(logger('controller:Grbl').error).not.toHaveBeenCalledWith('Unknown command: unload');
  });

  it('B2: opening an already open port calls back without success-side effects', async () => {
    h = await createHarness();
    const second = jest.fn();
    h.socket.clear();
    h.controller.open(second);
    await flush();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith();
    expect(h.connection.openCalls).toBe(1);
    expect(h.connection.listenerCount('data')).toBe(1);
    expect(h.socket.events).toEqual([]);
  });

  it('B2: a second open while the first one is still in flight is rejected, the first still succeeds', async () => {
    h = await createHarness({ open: false, controllerOptions: { pin: { dtr: true } } });
    const second = jest.fn();
    h.controller.open(h.openCallback);
    h.controller.open(second);
    await advance(200);
    expect(second.mock.calls[0][0].message).toMatch(/being opened/);
    expect(h.openCallback).toHaveBeenCalledTimes(1);
    expect(h.openCallback).toHaveBeenCalledWith();
    expect(h.controller.isOpen()).toBeTruthy();
    expect(h.connection.listenerCount('data')).toBe(1);
  });
});

describe('failed open', () => {
  it('B3: reports a serializable error and tears everything down', async () => {
    h = await createHarness({ open: false });
    h.socket.clear();
    const { controller, connection } = h;
    connection.nextOpenError = new Error('Error: Opening /dev/ttyFAKE: Resource busy');

    await h.openPort();

    expect(h.openCallback).toHaveBeenCalledTimes(1);
    expect(h.openCallback.mock.calls[0][0].message).toMatch(/Resource busy/);
    // serialport:error carries { code, message } instead of an Error (which JSON-serialises to {})
    expect(h.socket.events).toEqual([
      ['serialport:error', {
        err: { code: 'ERR_OPEN', message: 'Error: Opening /dev/ttyFAKE: Resource busy' },
        port: '/dev/ttyFAKE',
      }],
    ]);
    expect(h.engine.io.emit).not.toHaveBeenCalled();

    // The half-initialized controller is destroyed
    expect(controller.queryTimer).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
    expect(connection.listenerCount('data')).toBe(0);
    expect(connection.listenerCount('close')).toBe(0);
    expect(connection.listenerCount('error')).toBe(0);
    expect(controller.sockets).toEqual({});
    expect(controller.runner).toBeNull();
    expect(controller.isClose()).toBe(true);
  });

  it('B3: the half-open port is released', async () => {
    h = await createHarness({ open: false });
    h.connection.nextOpenError = new Error('busy');
    await h.openPort();
    expect(h.connection.closeCalls).toBe(1);
    expect(h.connection.port).toBeNull();
  });

  it('writes nothing after a failed open', async () => {
    h = await createHarness({ open: false });
    h.connection.nextOpenError = new Error('busy');
    await h.openPort();
    await h.tick(40);
    expect(h.wire).toEqual([]);
  });

  it('B4: a retry on the destroyed controller answers with an error and stacks no listeners', async () => {
    h = await createHarness({ open: false });
    h.connection.nextOpenError = new Error('busy');
    await h.openPort();

    const retry = jest.fn();
    h.controller.open(retry);
    await flush();

    expect(retry.mock.calls[0][0].message).toMatch(/not available/);
    expect(h.connection.listenerCount('data')).toBe(0);
    expect(h.connection.openCalls).toBe(1);
  });

  it('B4: GrblConnection keeps exactly one set of listeners across a failed and a successful open', async () => {
    const GrblConnection = require('../GrblConnection').default;
    const connection = new FakeSerialConnection({ path: '/dev/ttyFAKE' });
    const host = {
      options: { port: '/dev/ttyFAKE', baudrate: 115200 },
      type: 'Grbl',
      engine: { io: { emit: jest.fn() } },
      emit: jest.fn(),
      destroy: jest.fn(), // the controller is not torn down here, so the connection is reused
      clearActionValues: jest.fn(),
      command: jest.fn(),
      workflow: { stop: jest.fn() },
      sender: { state: { gcode: '' } },
    };
    const link = new GrblConnection(host, { createConnection: () => connection });

    connection.nextOpenError = new Error('busy');
    const failed = jest.fn();
    link.open(failed);
    expect(failed.mock.calls[0][0].message).toBe('busy');
    expect(connection.listenerCount('data')).toBe(0);
    expect(host.destroy).toHaveBeenCalledTimes(1);

    const ok = jest.fn();
    link.open(ok);
    await flush();
    expect(ok).toHaveBeenCalledWith();
    expect(connection.listenerCount('data')).toBe(1);
    expect(connection.listenerCount('close')).toBe(1);
    expect(connection.listenerCount('error')).toBe(1);
  });
});

describe('init sequence', () => {
  it('startup banner marks the controller ready and sends `$$` once, then fires controller:ready after 50 ms', async () => {
    h = await createHarness();
    h.receive('Grbl 1.1h [\'$\' for help]');
    expect(h.controller.ready).toBe(true);
    expect(h.controller.initialized).toBe(true);
    expect(h.takeWire()).toEqual(['$$\n']);
    expect(h.triggers).not.toContain('controller:ready');

    await advance(49);
    expect(h.triggers).not.toContain('controller:ready');
    await advance(1);
    expect(h.triggers).toContain('controller:ready');
  });

  it('a status report without a banner also initializes (UART without reset)', async () => {
    h = await createHarness();
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    expect(h.controller.ready).toBe(true);
    expect(h.controller.initialized).toBe(true);
    expect(h.takeWire()).toEqual(['$$\n']);
  });

  it('B5: a later banner (soft reset) clears the poll bookkeeping and reads `$$` again, without a second controller:ready', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    h.triggers.length = 0;
    h.controller.actionMask.queryStatusReport = true;
    h.controller.actionTime.queryStatusReport = 123;
    h.receive('Grbl 1.1h [\'$\' for help]');
    expect(h.takeWire()).toEqual(['$$\n']);
    expect(h.controller.actionMask.queryStatusReport).toBe(false);
    expect(h.controller.actionTime.queryStatusReport).toBe(0);
    expect(h.controller.ready).toBe(true);
    await advance(100);
    expect(h.triggers).not.toContain('controller:ready');
  });

  it('B5: a banner during a running program does not write `$$` into the stream', async () => {
    h = await createHarness({ ready: true });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.takeWire();
    h.receive('Grbl 1.1h [\'$\' for help]');
    expect(h.takeWire()).toEqual([]);
  });

  it('while not ready only a throttled (2 s, trailing) `?` probe is written', async () => {
    h = await createHarness();
    // The first tick (250 ms) arms the throttle; its trailing edge fires 2000 ms later.
    await h.tick(8); // 2000 ms
    expect(h.wire).toEqual([]);
    await h.tick(1); // 2250 ms
    expect(h.takeWire()).toEqual(['?']);
    await h.tick(7);
    expect(h.wire).toEqual([]);
    await h.tick(1); // 4250 ms
    expect(h.takeWire()).toEqual(['?']);
  });
});

describe('close', () => {
  it('without a connection reports an error through the callback', async () => {
    h = await createHarness({ open: false });
    h.controller.connection = null;
    const cb = jest.fn();
    h.controller.close(cb);
    expect(cb.mock.calls[0][0].message).toBe('Serial port "/dev/ttyFAKE" is not available');
  });

  it('emits serialport:close, broadcasts, detaches listeners and closes the port', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.engine.io.emit.mockClear();
    const cb = jest.fn();

    h.controller.close(cb);

    expect(h.controller.ready).toBe(false);
    expect(h.controller.initialized).toBe(false);
    expect(h.socket.events).toEqual([['serialport:close', { port: '/dev/ttyFAKE', inuse: false }]]);
    expect(h.engine.io.emit).toHaveBeenCalledWith('serialport:change', { port: '/dev/ttyFAKE', inuse: false });
    expect(h.connection.listenerCount('data')).toBe(0);
    expect(h.connection.closeCalls).toBe(1);
    expect(cb).toHaveBeenCalledWith(null);
  });

  it('on an already closed port still announces the close but skips connection.close', async () => {
    h = await createHarness({ open: false });
    h.socket.clear();
    const cb = jest.fn();
    h.controller.close(cb);
    expect(h.socket.names()).toEqual(['serialport:close']);
    expect(cb).toHaveBeenCalledWith(null);
    expect(h.connection.closeCalls).toBe(0);
  });

  it('close() does not destroy the controller (timer and runner survive)', async () => {
    h = await createHarness({ ready: true });
    h.controller.close(jest.fn());
    expect(h.controller.queryTimer).not.toBeNull();
    expect(h.controller.runner).not.toBeNull();
    expect(h.storeUnset).not.toHaveBeenCalled();
  });

  it('stops polling after close', async () => {
    h = await createHarness({ ready: true });
    await h.tick(2);
    h.takeWire();
    h.controller.close(jest.fn());
    await h.tick(40);
    expect(h.wire).toEqual([]);
  });
});

describe('connection loss', () => {
  it('serialport "close" event tears the controller down: store.unset + destroy', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    const { connection, controller } = h;

    connection.lose(new Error('device disconnected'));

    // B12: a USB loss is announced as `serialport:close` with reason 'lost' (a user close has none)
    expect(h.socket.events).toEqual([['serialport:close', { port: '/dev/ttyFAKE', inuse: false, reason: 'lost' }]]);
    expect(h.engine.io.emit).toHaveBeenLastCalledWith('serialport:change', { port: '/dev/ttyFAKE', inuse: false });
    expect(h.storeUnset).toHaveBeenCalledWith('controllers["/dev/ttyFAKE"]');
    expect(controller.queryTimer).toBeNull();
    expect(controller.runner).toBeNull();
    expect(controller.sender).toBeNull();
    expect(controller.feeder).toBeNull();
    expect(controller.workflow).toBeNull();
    expect(controller.connection).toBeNull();
    expect(controller.sockets).toEqual({});
    expect(jest.getTimerCount()).toBe(0);
  });

  it('B12: the loaded program is named in the log when the connection is lost', async () => {
    h = await createHarness({ ready: true });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.connection.lose(new Error('device disconnected'));
    expect(logger('controller:Grbl').warn).toHaveBeenCalledWith(expect.stringContaining('while program "job.nc" was loaded'));
  });

  it('B12: a user close carries no reason', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.controller.close(jest.fn());
    expect(h.socket.events).toEqual([['serialport:close', { port: '/dev/ttyFAKE', inuse: false }]]);
  });

  it('serialport "error" event only clears the ready flag', async () => {
    h = await createHarness({ ready: true });
    h.connection.emit('error', new Error('io error'));
    expect(h.controller.ready).toBe(false);
    expect(h.controller.initialized).toBe(true);
    expect(h.storeUnset).not.toHaveBeenCalled();
    expect(h.controller.runner).not.toBeNull();
  });

  it('B5: after an error the next status report makes it ready again and reads `$$` anew (no second controller:ready)', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    h.triggers.length = 0;
    h.connection.emit('error', new Error('io error'));
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    expect(h.controller.ready).toBe(true);
    expect(h.takeWire()).toEqual(['$$\n']);
    await advance(100);
    expect(h.triggers).not.toContain('controller:ready');
  });
});
