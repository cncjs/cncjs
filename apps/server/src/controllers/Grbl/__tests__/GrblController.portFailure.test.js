/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// B16: a port that cannot be opened (held by another program) and a port that disappears under a running
// controller. Nothing of the controller may stay behind, the clients are told, and no error may escape
// as an uncaught exception (the server keeps running after one, see logger `exitOnError: false`).
import {
  FakeSerialConnection,
  GrblController,
  createHarness,
  destroyHarness,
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

const lockError = () => new Error('Error Resource temporarily unavailable Cannot lock port');

describe('repeated failed opens (port held by another program)', () => {
  it('leave no timer, listener, client or transport behind, however often they repeat', async () => {
    const baseline = jest.getTimerCount();
    const engine = { io: { emit: jest.fn() } };
    const connections = [];
    const controllers = [];

    for (let i = 0; i < 300; i++) {
      const controller = new GrblController(engine, { port: '/dev/ttyACM0', baudrate: 115200 }, {
        createConnection: (settings) => {
          const connection = new FakeSerialConnection(settings);
          connection.nextOpenError = lockError();
          connections.push(connection);
          return connection;
        },
      });
      controller.addConnection({ id: `socket-${i}`, emit: jest.fn() });
      const callback = jest.fn();
      controller.open(callback);
      await Promise.resolve();

      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls[0][0]).toBeInstanceOf(Error);
      controllers.push(controller);
    }

    expect(jest.getTimerCount()).toBe(baseline);
    controllers.forEach((controller) => {
      expect(controller.destroyed).toBe(true);
      expect(controller.queryTimer).toBeNull();
      expect(controller.sockets).toEqual({});
      expect(controller.connection).toBeNull();
    });
    connections.forEach((connection) => {
      ['data', 'close', 'error'].forEach((name) => expect(connection.listenerCount(name)).toBe(0));
    });
    // The failed port is released again each time
    expect(connections.every((connection) => connection.closeCalls === 1)).toBe(true);
  });

  it('tells the clients with a machine-readable error and does not announce an open port', async () => {
    h = await createHarness({ open: false });
    h.connection.nextOpenError = lockError();

    h.controller.open(h.openCallback);

    expect(h.socket.names()).toContain('serialport:error');
    expect(h.socket.names()).not.toContain('serialport:open');
    const [, payload] = h.socket.only('serialport:error')[0];
    expect(payload).toEqual({
      port: '/dev/ttyFAKE',
      err: { code: 'EPORTLOCKED', message: 'Error Resource temporarily unavailable Cannot lock port' },
    });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('port loss', () => {
  const notOpen = () => new Error('Port is not open');

  it('during polling: closes cleanly, tells the clients, unregisters and destroys', async () => {
    h = await createHarness({ ready: true });
    await h.tick(3);
    h.socket.clear();
    h.takeWire();

    h.connection.lose(Object.assign(new Error('Writing to COM port (GetOverlappedResult): Unknown error code 22'), { disconnected: true }));

    expect(h.socket.only('serialport:close')).toEqual([['serialport:close', { port: '/dev/ttyFAKE', inuse: false, reason: 'lost' }]]);
    expect(h.storeUnset).toHaveBeenCalledWith('controllers["/dev/ttyFAKE"]');
    expect(h.controller.destroyed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    ['data', 'close', 'error'].forEach((name) => expect(h.connection.listenerCount(name)).toBe(0));

    // Time passes: nothing ticks, nothing is written, nothing throws
    await h.tick(20);
    expect(h.wire).toEqual([]);
  });

  it('during streaming: the program is dropped with the controller and the loss is reported once', async () => {
    h = await createHarness({ ready: true });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2\nG0 X3');
    h.controller.command('gcode:start');
    h.socket.clear();

    h.connection.lose({ disconnected: true, message: 'device gone' });

    expect(h.socket.only('serialport:close')).toHaveLength(1);
    expect(h.controller.destroyed).toBe(true);
    expect(h.storeUnset).toHaveBeenCalledTimes(1);
  });

  it('a write error `Port is not open` is the same loss, also without a close event', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();

    h.connection.emit('error', notOpen());

    expect(h.socket.only('serialport:close')).toHaveLength(1);
    expect(h.controller.destroyed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('error, then close, then another close: one clean teardown and nothing thrown', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    const { connection } = h;

    expect(() => {
      connection.emit('error', Object.assign(new Error('EIO'), { code: 'EIO' }));
      connection.lose({ disconnected: true });
      connection.lose({ disconnected: true });
      connection.emit('error', notOpen());
    }).not.toThrow();

    expect(h.socket.only('serialport:close')).toHaveLength(1);
    expect(h.storeUnset).toHaveBeenCalledTimes(1);
  });

  it('a transport whose write throws is a lost port, not an uncaught exception', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.connection.write = () => {
      throw new Error('Port is not open');
    };

    expect(() => h.controller.writeln('G0 X1')).not.toThrow();

    expect(h.socket.only('serialport:close')).toHaveLength(1);
    expect(h.controller.destroyed).toBe(true);
  });

  it('a transient error (not a loss) keeps the controller', async () => {
    h = await createHarness({ ready: true });
    h.connection.emit('error', new Error('Something odd'));
    expect(h.controller.destroyed).toBe(false);
  });

  it('losing the port while the control flags are still set does not announce an open port', async () => {
    h = await createHarness({ open: false, controllerOptions: { pin: { dtr: true } } });
    h.controller.open(h.openCallback);
    // The open handshake waits 100 ms before it sets DTR
    h.connection.lose({ disconnected: true });
    await jest.advanceTimersByTimeAsync(300);

    expect(h.socket.names()).not.toContain('serialport:open');
    expect(h.openCallback).toHaveBeenCalledTimes(1);
    expect(h.openCallback.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

describe('destroy', () => {
  it('is idempotent and releases a port that is still open', async () => {
    h = await createHarness({ ready: true });
    const { connection } = h;

    h.controller.destroy();
    h.controller.destroy();

    expect(connection.closeCalls).toBe(1);
    expect(h.controller.isClose()).toBe(true);
    expect(() => h.controller.writeln('?')).not.toThrow();
  });
});
