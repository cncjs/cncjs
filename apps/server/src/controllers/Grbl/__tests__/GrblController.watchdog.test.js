/* eslint-env jest */
// B17.4: a port that is open but whose controller sends no status report, or whose serial writes do not
// complete, is reported once (log + `controller:health` in the shared machine state) and can be reconnected.
import {
  createHarness, destroyHarness, startClock, stopClock, advance,
} from './helpers/grblHarness';
import logger from '../../../lib/logger';
import { HOMING_MAX_MS, STATUS_SILENCE_MS, STUCK_JOG_REPLY_MS } from '../GrblWatchdog';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';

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

const log = logger('controller:Grbl');
const healthEvents = () => h.socket.only('controller:health').map(([, payload]) => payload);

describe('controller watchdog', () => {
  it('reports a controller that sends no status report for more than 2 s, once', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    await advance(1000);
    h.receive(IDLE);
    expect(h.controller.watchdog.responding).toBe(true);
    log.error.mockClear();

    await advance(STATUS_SILENCE_MS + 600);
    expect(h.controller.watchdog.responding).toBe(false);
    await advance(5000);
    expect(healthEvents()).toEqual([{ responding: false, reason: 'no-status', since: expect.any(Number) }]);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0][0]).toMatch(/not responding/);
    expect(h.controller.machine.state.health).toEqual({ responding: false, reason: 'no-status', since: expect.any(Number) });
  });

  it('recovers with the next status report', async () => {
    h = await createHarness({ ready: true });
    await advance(STATUS_SILENCE_MS + 600);
    expect(h.controller.watchdog.responding).toBe(false);
    h.receive(IDLE);
    expect(h.controller.watchdog.responding).toBe(true);
    expect(healthEvents().map((e) => e.responding)).toEqual([false, true]);
    expect(h.controller.machine.state.health.responding).toBe(true);
  });

  it('reports a serial write that does not complete for more than 2 s, even while status reports arrive', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.connection.stalledMs = 2500;
    await advance(600);
    h.receive(IDLE);
    expect(h.controller.watchdog.reason).toBe('write-stall');
    expect(healthEvents()).toEqual([{ responding: false, reason: 'write-stall', since: expect.any(Number) }]);
    h.connection.stalledMs = 0;
    await advance(600);
    h.receive(IDLE);
    expect(h.controller.watchdog.responding).toBe(true);
  });

  it.each(['$H', '$HX', '$hz'])('stays quiet while Grbl homes (%s sends no status report) until its reply', async (line) => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.controller.writeln(line);
    await advance(90000); // a slow search over the whole axis
    expect(h.controller.watchdog.responding).toBe(true);
    h.receive('ok');
    await advance(STATUS_SILENCE_MS - 500);
    expect(h.controller.watchdog.responding).toBe(true);
    await advance(1100);
    expect(h.controller.watchdog.responding).toBe(false);
  });

  it('a homing alarm ends the quiet time', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.controller.writeln('$H');
    await advance(10000);
    h.receive('ALARM:9');
    await advance(STATUS_SILENCE_MS + 600);
    expect(h.controller.watchdog.responding).toBe(false);
  });

  it('homing without a reply counts as not responding after the homing time limit', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.controller.writeln('$H');
    await advance(HOMING_MAX_MS + 1000);
    expect(h.controller.watchdog.responding).toBe(false);
  });

  it('stays quiet while the port is closed', async () => {
    h = await createHarness({ open: false });
    await advance(10000);
    expect(healthEvents()).toEqual([]);
  });

  it('a feeder that waits for the reply of a dropped jog line is released after 3 s Idle', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.controller.command('gcode', '$J=G91 G21 X1 F100');
    h.controller.command('gcode', 'G0 X5');
    h.takeWire();
    for (let t = 0; t < STUCK_JOG_REPLY_MS + 1500; t += 500) {
      h.receive(IDLE);
      await advance(500);
    }
    expect(h.takeWire().filter((w) => w !== '?' && w !== '$G\n')).toEqual(['G0 X5\n']);
  });
});

describe('reconnect', () => {
  it('closes and reopens the port, keeps the clients attached and stops the program', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.socket.clear();
    const callback = jest.fn();
    h.controller.command('reconnect', callback);
    await advance(50);
    expect(callback).toHaveBeenCalledWith(null);
    expect(h.connection.closeCalls).toBe(1);
    expect(h.connection.openCalls).toBe(2);
    expect(h.connection.isOpen).toBe(true);
    expect(h.socket.names()).toContain('serialport:open');
    expect(h.socket.names()).not.toContain('serialport:close');
    expect(h.controller.sockets[h.socket.id]).toBeDefined();
    // Grbl's banner after the reset brings the controller up again
    h.receive('Grbl 1.1f [\'$\' for help]');
    await advance(100);
    expect(h.controller.ready).toBe(true);
  });

  it('restarts the silence count, so a reconnect clears the flag after the next status', async () => {
    h = await createHarness({ ready: true });
    await advance(STATUS_SILENCE_MS + 600);
    expect(h.controller.watchdog.responding).toBe(false);
    h.controller.command('reconnect');
    await advance(50);
    expect(h.controller.watchdog.responding).toBe(true);
  });

  it('reports a failed reopen through the callback', async () => {
    h = await createHarness({ ready: true });
    const callback = jest.fn();
    const close = h.connection.close.bind(h.connection);
    h.connection.close = (cb) => {
      h.connection.nextOpenError = new Error('Error: No such file or directory, cannot open /dev/ttyFAKE');
      close(cb);
    };
    h.controller.command('reconnect', callback);
    await advance(50);
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/cannot open/) }));
  });
});
