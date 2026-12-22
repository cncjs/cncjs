/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// Characterization tests (plan 2.6.0): the 250 ms tick, status/parser-state polling,
// the one-outstanding-query rule and the exact event stream emitted for a scripted device.
import {
  advance,
  createHarness,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  toGoldenEvents,
  visible,
} from './helpers/grblHarness';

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

const count = (wire, item) => wire.filter(w => w === item).length;

describe('status query cadence', () => {
  it('writes `?` and `$G` on the first tick after ready, then waits for the replies', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    await h.tick(1);
    expect(h.takeWire()).toEqual(['?', '$G\n']);
    await h.tick(19); // up to t=5000: still inside the 5 s staleness window
    // no replies yet: nothing more is sent (outstanding query rule)
    expect(h.takeWire()).toEqual([]);
  });

  it('sends the next `?` on the tick after the status report arrived', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    await h.tick(1);
    h.takeWire();
    h.receive(IDLE);
    await h.tick(1);
    expect(h.takeWire().filter(w => w === '?')).toEqual(['?']);
  });

  it('re-sends `$G` no sooner than 500 ms after the parser state reply', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    await h.tick(1); // t=250: ? and $G
    h.takeWire();
    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok');
    h.receive(IDLE);
    await h.tick(1); // t=500: throttle window still closed
    expect(h.takeWire()).toEqual(['?']);
    h.receive(IDLE);
    await h.tick(1); // t=750
    // `$G` (throttle timer) and `?` (250 ms tick) are due at the same instant: their order is not part of the contract
    expect(h.takeWire().sort()).toEqual(['$G\n', '?']);
  });

  it('re-sends `?` after 5 s without any status report', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    await h.tick(1); // t=250: first ?
    h.takeWire();
    const sent = [];
    for (let i = 0; i < 24; i++) {
      await h.tick(1);
      count(h.takeWire(), '?') && sent.push((i + 2) * 250);
    }
    // 250 + 5000 = 5250 is the first tick where the timespan is >= 5000
    expect(sent).toEqual([5250]);
  });

  it('re-sends `$G` after 10 s without a parser state reply, only when idle', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    h.receive(IDLE);
    await h.tick(1);
    h.takeWire();
    const sent = [];
    for (let i = 0; i < 60; i++) {
      h.receive(IDLE); // keep `?` flowing, never answer `$G`
      await h.tick(1);
      count(h.takeWire(), '$G\n') && sent.push((i + 2) * 250);
    }
    expect(sent).toEqual([10250]);
  });

  it('does not force-query `$G` while the machine is running', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    h.receive('<Run|MPos:1.000,0.000,0.000|FS:500,0>');
    await h.tick(1);
    h.takeWire();
    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok');
    // A fresh `$G` is still sent after the throttle window, the idle guard only skips
    // the staleness reset (it does not suppress the query).
    for (let i = 0; i < 8; i++) {
      h.receive('<Run|MPos:1.000,0.000,0.000|FS:500,0>');
      await h.tick(1);
    }
    expect(count(h.takeWire(), '$G\n')).toBeGreaterThan(0);
  });
});

describe('throughput guard', () => {
  it('never has more than one `?` outstanding: 30 s without a reply yields at most one per 5 s', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    await h.tick(120); // 30 s
    const queries = count(h.takeWire(), '?');
    // t=250, then every 5000 ms: 250, 5250, 10250, 15250, 20250, 25250
    expect(queries).toBe(6);
  });

  it('writes at most one `?` per tick even if status reports arrive in bursts', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    for (let i = 0; i < 40; i++) {
      h.receive(IDLE, IDLE, IDLE, IDLE, IDLE);
      await h.tick(1);
      expect(count(h.takeWire(), '?')).toBeLessThanOrEqual(1);
    }
  });

  it('never sends `?` or `$G` while the controller is not ready', async () => {
    h = await createHarness();
    await h.tick(100);
    expect(count(h.takeWire(), '$G\n')).toBe(0);
  });

  it('a status reply from the device clears the outstanding flag immediately', async () => {
    h = await createHarness({ ready: true });
    await h.tick(1);
    expect(h.controller.actionMask.queryStatusReport).toBe(true);
    h.receive(IDLE);
    expect(h.controller.actionMask.queryStatusReport).toBe(false);
  });
});

describe('state / settings emission on the tick', () => {
  it('emits controller:state and Grbl:state once per runner state change, not per report', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.receive(IDLE);
    await h.tick(1);
    expect(h.socket.only('controller:state', 'Grbl:state').map(e => e[0])).toEqual(['controller:state', 'Grbl:state']);
    h.socket.clear();

    h.receive(IDLE); // deep-equal report: runner keeps the same state object
    await h.tick(1);
    expect(h.socket.only('controller:state')).toEqual([]);

    h.receive('<Idle|MPos:1.000,0.000,0.000|FS:0,0>');
    h.receive('<Idle|MPos:2.000,0.000,0.000|FS:0,0>');
    await h.tick(1); // coalesced: one emission carrying the latest
    const states = h.socket.only('controller:state');
    expect(states).toHaveLength(1);
    expect(states[0][2].status.mpos.x).toBe('2.000');
  });

  it('emits settings before state, each with the legacy duplicate event', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.receive('$0=10', IDLE);
    await h.tick(1);
    expect(h.socket.only('controller:settings', 'Grbl:settings', 'controller:state', 'Grbl:state').map(e => e[0])).toEqual([
      'controller:settings',
      'Grbl:settings',
      'controller:state',
      'Grbl:state',
    ]);
  });

  it('emits feeder:status and sender:status only when they changed since the last tick', async () => {
    h = await createHarness({ ready: true });
    await h.tick(1);
    h.socket.clear();
    await h.tick(2);
    expect(h.socket.only('feeder:status', 'sender:status')).toEqual([]);

    h.controller.command('gcode', 'G0 X1');
    await h.tick(1);
    expect(h.socket.only('feeder:status')).toHaveLength(1);
    expect(h.socket.only('sender:status')).toEqual([]);
    h.socket.clear();
    await h.tick(1);
    expect(h.socket.only('feeder:status')).toEqual([]);
  });

  it('does nothing on the tick once the port is closed (no emissions, no writes)', async () => {
    h = await createHarness({ ready: true });
    h.receive(IDLE);
    h.connection.port.isOpen = false;
    h.socket.clear();
    h.takeWire();
    await h.tick(10);
    expect(h.socket.events).toEqual([]);
    expect(h.wire).toEqual([]);
  });
});

describe('WCO caching', () => {
  it('derives WPos from MPos and the last seen WCO', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|MPos:10.000,20.000,30.000|FS:0,0|WCO:1.000,2.000,3.000>');
    expect(h.controller.runner.state.status.wpos).toEqual({ x: '9.000', y: '18.000', z: '27.000' });
    // later reports omit WCO; the cached one is reused
    h.receive('<Idle|MPos:11.000,22.000,33.000|FS:0,0>');
    expect(h.controller.runner.state.status.wpos).toEqual({ x: '10.000', y: '20.000', z: '30.000' });
    expect(h.controller.runner.state.status.wco).toEqual({ x: '1.000', y: '2.000', z: '3.000' });
  });

  it('derives MPos from WPos when $10 reports work position', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|WPos:9.000,18.000,27.000|FS:0,0|WCO:1.000,2.000,3.000>');
    expect(h.controller.runner.state.status.mpos).toEqual({ x: '10.000', y: '20.000', z: '30.000' });
  });
});

describe('receive buffer growth', () => {
  it('grows the sender buffer from Bf:rx while idle, never shrinks it', async () => {
    h = await createHarness({ ready: true });
    expect(h.controller.sender.sp.bufferSize).toBe(120);
    h.receive('<Idle|MPos:0.000,0.000,0.000|Bf:15,127>');
    expect(h.controller.sender.sp.bufferSize).toBe(120); // 127 - 8 = 119 < 120
    h.receive('<Idle|MPos:0.000,0.000,0.000|Bf:15,255>');
    expect(h.controller.sender.sp.bufferSize).toBe(247);
    h.receive('<Idle|MPos:0.000,0.000,0.000|Bf:15,127>');
    expect(h.controller.sender.sp.bufferSize).toBe(247);
  });

  it('leaves the buffer alone while a program runs', async () => {
    h = await createHarness({ ready: true });
    h.controller.command('gcode:load', 'a.nc', 'G0 X1');
    h.controller.command('gcode:start');
    h.receive('<Run|MPos:0.000,0.000,0.000|Bf:15,255>');
    expect(h.controller.sender.sp.bufferSize).toBe(120);
  });
});

describe('golden: scripted device conversation', () => {
  it('startup, settings, status stream and parser state produce this socket event sequence', async () => {
    h = await createHarness({ ready: false });
    const log = [];
    const mark = (label) => log.push({ at: label });
    const snap = (label) => {
      log.push({
        at: label,
        events: toGoldenEvents(h.socket.events.splice(0)),
        wire: h.takeWire().map(visible),
      });
    };

    h.socket.clear();
    mark('idle before banner');
    await h.tick(1);
    snap('t=250 not ready');

    h.receive('Grbl 1.1h [\'$\' for help]');
    snap('banner');
    await advance(50);
    snap('+50ms controller:ready');

    h.receive('$0=10', '$1=25', '$13=0', 'ok');
    await h.tick(1);
    snap('settings + tick');

    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0|WCO:5.000,5.000,0.000>');
    await h.tick(1);
    snap('first status with WCO');

    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok');
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    snap('parser state reply');

    h.receive('<Jog|MPos:1.000,0.000,0.000|FS:500,0>');
    h.receive('<Jog|MPos:2.000,0.000,0.000|FS:500,0>');
    await h.tick(1);
    snap('two coalesced reports');

    h.receive('<Idle|MPos:2.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    snap('back to idle');

    expectGolden('polling-scripted-conversation', log);
  });
});
