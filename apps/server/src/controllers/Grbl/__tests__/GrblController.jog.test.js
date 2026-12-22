/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// PLAN 5C.1 + B17: the jog dead-man switch and streamer. `jog:start` streams SHORT `$J=` segments while the
// client keeps the session alive with `jog:heartbeat`; the server sends 0x85 + `G4P0` when the heartbeat stops,
// the socket leaves, the client cancels or the status reports stop. No new jog starts before the `G4P0` ok.
import {
  createHarness,
  destroyHarness,
  createSocket,
  startClock,
  stopClock,
  advance,
} from './helpers/grblHarness';
import {
  JOG_CANCEL_SYNC_TIMEOUT_MS,
  JOG_MAX_AHEAD_MM,
  JOG_MAX_OUTSTANDING,
} from '../JogSession';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
const JOG = '<Jog|MPos:1.000,0.000,0.000|FS:500,0>';

let h;
let owner;

beforeEach(() => {
  startClock();
});

afterEach(() => {
  destroyHarness(h);
  h = null;
  jest.restoreAllMocks();
  stopClock();
});

const ready = async (status = IDLE, lines = []) => {
  h = await createHarness({ ready: true });
  lines.forEach(line => h.receive(line));
  h.receive(status);
  await h.tick(1);
  h.takeWire();
  owner = h.socket;
  return h;
};

// The machine of the user's report: positive machine space, soft limits off, homing on
const USER_SETTINGS = ['$20=0', '$22=1', '$130=1500', '$131=1500', '$132=300', '$133=280', '$110=4000', '$111=4000', '$112=500', '$120=25', '$121=25', '$122=10'];
const USER_STATUS = '<Idle|MPos:189.362,37.590,2.537|FS:0,0>';

const start = (params = { axes: { y: 1 }, feedrate: 1000 }, socket = owner) => {
  const ack = jest.fn();
  h.controller.clientCommand(socket, 'jog:start', params, ack);
  return ack;
};
const beat = (id, socket = owner) => h.controller.clientCommand(socket, 'jog:heartbeat', { id });
const cancels = (wire) => wire.filter(w => w === '\x85').length;
const jogLines = (wire) => wire.filter(w => w.startsWith('$J='));
const wordOf = (line, axis) => {
  const m = new RegExp(`${axis.toUpperCase()}(-?[\\d.]+)`).exec(line);
  return m ? Number(m[1]) : 0;
};

// A tiny machine behind the fake port: it acknowledges every `$J=` line, runs through the queued distance at
// `speed` mm/s on one axis and reports status every 100 ms. Options turn the pieces off to model failures.
const createMachine = ({ axis = 'y', position = 0, speed = 20, base = { x: 0, y: 0, z: 0 } } = {}) => {
  const machine = {
    position, queued: 0, sent: [], lines: [], extra: [], ticks: 0,
  };
  const report = () => {
    const pos = { ...base, [axis]: machine.position };
    const state = machine.queued > 0.001 ? 'Jog' : 'Idle';
    h.receive(`<${state}|MPos:${pos.x.toFixed(3)},${pos.y.toFixed(3)},${pos.z.toFixed(3)}|FS:0,0>`);
  };
  machine.report = report;
  machine.run = async (ms, {
    id = null, ack = true, status = true, move = true,
  } = {}) => {
    for (let t = 0; t < ms; t += 20) {
      await advance(20);
      machine.ticks += 1;
      h.takeWire().forEach((data) => {
        machine.lines.push(data);
        if (data.startsWith('$J=')) {
          const delta = wordOf(data, axis);
          machine.sent.push(delta);
          machine.queued += delta;
          if (ack) {
            h.receive('ok');
          }
        } else if (data === '\x85') {
          machine.queued = 0; // jog cancel flushes the planner
        } else if (data === 'G4P0\n') {
          if (ack) {
            h.receive('ok');
          }
        }
      });
      if (move && machine.queued !== 0) {
        const step = Math.min(Math.abs(machine.queued), speed * 0.02) * Math.sign(machine.queued);
        machine.position += step;
        machine.queued -= step;
      }
      if (machine.ticks % 5 === 0) {
        if (status) {
          report();
        }
        if (id) {
          beat(id);
        }
      }
    }
  };
  machine.total = () => machine.sent.reduce((sum, v) => sum + v, 0);
  return machine;
};

describe('jog:start', () => {
  it('streams a short $J= segment (about 60 ms of motion) and returns a session id', async () => {
    await ready();
    const ack = start();
    expect(h.takeWire()).toEqual(['$J=G91 G21 Y1 F1000\n']);
    expect(ack).toHaveBeenCalledWith(null, { id: expect.any(String) });
    expect(h.controller.jog.isActive()).toBe(true);
  });

  it('keeps the direction of several axes and converts inches/min to mm/min', async () => {
    await ready();
    start({ axes: { x: -1, y: 1 }, feedrate: 10, units: 'in' });
    // 254 mm/min = 4.23 mm/s, 60 ms = 0.254 mm of path, 0.18 mm per axis
    expect(h.takeWire()).toEqual(['$J=G91 G21 X-0.17961 Y0.17961 F254\n']);
  });

  it('never sends the old single 1000 mm line', async () => {
    await ready();
    start();
    const machine = createMachine();
    const { id } = h.controller.jog.active;
    await machine.run(2000, { id });
    expect(Math.max(...machine.sent.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(machine.sent.length).toBeGreaterThan(10);
  });

  it.each([
    ['no axis', { axes: { y: 0 }, feedrate: 100 }],
    ['unknown axis', { axes: { q: 1 }, feedrate: 100 }],
    ['direction 2', { axes: { x: 2 }, feedrate: 100 }],
    ['no feedrate', { axes: { x: 1 } }],
    ['zero feedrate', { axes: { x: 1 }, feedrate: 0 }],
    ['bad units', { axes: { x: 1 }, feedrate: 1, units: 'cm' }],
    ['no params', null],
  ])('rejects invalid parameters: %s', async (name, params) => {
    await ready();
    const ack = start(params);
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_INVALID' });
    expect(h.takeWire()).toEqual([]);
  });

  it.each(['Run', 'Alarm', 'Hold', 'Door', 'Home'])('is not allowed while the machine is %s', async (state) => {
    await ready(`<${state}|MPos:0.000,0.000,0.000|FS:0,0>`);
    const ack = start();
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_NOT_ALLOWED' });
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.jog.isActive()).toBe(false);
  });

  it('is allowed while the machine is Jog', async () => {
    await ready(JOG);
    const ack = start();
    expect(ack).toHaveBeenCalledWith(null, { id: expect.any(String) });
  });

  it('is not allowed while a program runs', async () => {
    await ready();
    h.controller.workflow.start();
    const ack = start();
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_NOT_ALLOWED' });
  });

  it('needs a client socket', async () => {
    await ready();
    const ack = jest.fn();
    h.controller.command('jog:start', { axes: { x: 1 }, feedrate: 100 }, ack);
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_NOT_ALLOWED' });
  });

  it('is refused with ERR_JOG_BUSY while an MDI line waits for its reply', async () => {
    await ready();
    h.controller.command('gcode', 'G4 P1');
    h.takeWire();
    const ack = start();
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_BUSY' });
    expect(h.takeWire()).toEqual([]);
  });
});

describe('jog envelope (B17.1)', () => {
  it('positive machine space of the user: a - jog on Y stops at 0 and never goes below', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    expect(start({ axes: { y: -1 }, feedrate: 3000 }).mock.calls[0][0]).toBeNull();
    const machine = createMachine({ axis: 'y', position: 37.59, speed: 50, base: { x: 189.362, y: 0, z: 2.537 } });
    const { id } = h.controller.jog.active;
    await machine.run(5000, { id });
    // 37.59 mm of room minus the 0.1 mm margin
    expect(machine.total()).toBeCloseTo(-37.49, 3);
    expect(machine.position).toBeGreaterThanOrEqual(0.1 - 1e-6);
    expect(cancels(machine.lines)).toBe(0); // the stream ran out by itself, nothing to cancel
  });

  it('positive machine space of the user: a + jog on Y is allowed (it used to be refused)', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    const ack = start({ axes: { y: 1 }, feedrate: 1000 });
    expect(ack).toHaveBeenCalledWith(null, { id: expect.any(String) });
    expect(h.takeWire()).toEqual(['$J=G91 G21 Y1 F1000\n']);
  });

  it('Z at 2.537 has only 2.437 mm downwards, 297.4 mm upwards', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    start({ axes: { z: -1 }, feedrate: 500 });
    const machine = createMachine({ axis: 'z', position: 2.537, speed: 8, base: { x: 189.362, y: 37.59, z: 0 } });
    await machine.run(3000, { id: h.controller.jog.active.id });
    expect(machine.total()).toBeCloseTo(-2.437, 3);
  });

  it('negative machine space (stock Grbl): + stops at 0, - at -travel', async () => {
    await ready('<Idle|MPos:-50.000,-20.000,-5.000|FS:0,0>', ['$20=1', '$130=200', '$131=300', '$132=80']);
    start({ axes: { y: 1 }, feedrate: 600 });
    const machine = createMachine({ axis: 'y', position: -20, speed: 10, base: { x: -50, y: 0, z: -5 } });
    await machine.run(4000, { id: h.controller.jog.active.id });
    expect(machine.total()).toBeCloseTo(19.9, 3);
  });

  it('refuses at the end of the travel', async () => {
    await ready('<Idle|MPos:0.000,-300.000,0.000|FS:0,0>', ['$22=1', '$131=300']);
    const ack = start({ axes: { y: -1 }, feedrate: 600 });
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_LIMIT' });
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.jog.isActive()).toBe(false);
  });

  it('unknown sign (MPos at zero): only a short distance in either direction', async () => {
    await ready(IDLE, ['$22=1', '$131=300']);
    start({ axes: { y: 1 }, feedrate: 600 });
    const machine = createMachine({ axis: 'y', position: 0, speed: 10 });
    await machine.run(3000, { id: h.controller.jog.active.id });
    expect(machine.total()).toBeCloseTo(2.9, 3);
  });

  it('no homing and no soft limits: no envelope, the jog is capped at 1000 mm', async () => {
    await ready();
    start({ axes: { y: 1 }, feedrate: 600 });
    const machine = createMachine({ axis: 'y', position: 0, speed: 1000 });
    await machine.run(4000, { id: h.controller.jog.active.id });
    expect(machine.total()).toBeGreaterThan(5);
    expect(machine.total()).toBeLessThanOrEqual(1000);
  });

  it('inch reporting ($13=1): positions are converted', async () => {
    // Y at 1.5 in = 38.1 mm, positive space, 1500 mm travel
    await ready('<Idle|MPos:0.000,1.500,0.000|FS:0,0>', ['$13=1', '$22=1', '$131=1500']);
    start({ axes: { y: -1 }, feedrate: 600 });
    const lines = h.controller.jog.active;
    expect(lines.plan.room).toBeCloseTo(38.1 - 0.1, 3);
  });
});

describe('streaming and the bounded overrun (B17.2)', () => {
  it('queues at most v^2/2a + 0.2 s of motion ahead of the machine', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    start({ axes: { y: 1 }, feedrate: 1000 });
    // the machine does not move at all (frozen) but keeps acknowledging and reporting
    const machine = createMachine({ axis: 'y', position: 37.59, base: { x: 189.362, y: 0, z: 2.537 } });
    await machine.run(3000, { id: h.controller.jog.active.id, move: false });
    // v = 16.67 mm/s, a = 25 mm/s^2: 5.56 + 3.33 = 8.9 mm, plus one segment
    expect(machine.total()).toBeLessThanOrEqual(8.9 + 1 + 1e-6);
    expect(machine.total()).toBeGreaterThan(5);
  });

  it('the cap holds at a high feed: 4000 mm/min queues at most JOG_MAX_AHEAD_MM + one segment', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    start({ axes: { x: 1 }, feedrate: 4000 });
    const machine = createMachine({ axis: 'x', position: 189.362, base: { x: 0, y: 37.59, z: 2.537 } });
    await machine.run(3000, { id: h.controller.jog.active.id, move: false });
    expect(machine.total()).toBeLessThanOrEqual(JOG_MAX_AHEAD_MM + 4.01);
  });

  it('total stall: nothing is acknowledged, no status, no motion -> at most two segments, then 0x85', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    start({ axes: { y: 1 }, feedrate: 1000 });
    const machine = createMachine({ axis: 'y', position: 37.59, base: { x: 189.362, y: 0, z: 2.537 } });
    await machine.run(2000, { id: h.controller.jog.active.id, ack: false, status: false, move: false });
    expect(jogLines(machine.lines).length).toBeLessThanOrEqual(JOG_MAX_OUTSTANDING);
    expect(cancels(machine.lines)).toBe(1); // no status for 500 ms ends the session
    expect(machine.total()).toBeLessThanOrEqual(JOG_MAX_OUTSTANDING * 1);
  });

  it('keeps streaming while the machine moves: the lead stays small and the speed is not capped at 1000 mm/min', async () => {
    await ready(USER_STATUS, USER_SETTINGS);
    start({ axes: { y: 1 }, feedrate: 1000 });
    const machine = createMachine({ axis: 'y', position: 37.59, speed: 16.67, base: { x: 189.362, y: 0, z: 2.537 } });
    await machine.run(3000, { id: h.controller.jog.active.id });
    // runs at feed speed: ~50 mm in 3 s
    expect(machine.position - 37.59).toBeGreaterThan(40);
    expect(machine.total() - (machine.position - 37.59)).toBeLessThanOrEqual(8.9 + 1 + 0.5);
  });

  it('a Grbl error on a segment ends the session with a cancel', async () => {
    await ready();
    start();
    h.takeWire();
    h.receive('error:15');
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    expect(h.controller.jog.isActive()).toBe(false);
  });

  it('ends quietly (no cancel) when the machine is Idle again with nothing outstanding', async () => {
    await ready(IDLE, ['$22=1', '$131=300']);
    h.receive('<Idle|MPos:0.000,-299.000,0.000|FS:0,0>');
    start({ axes: { y: -1 }, feedrate: 600 });
    const machine = createMachine({ axis: 'y', position: -299, speed: 10 });
    await machine.run(3000, { id: h.controller.jog.active.id });
    expect(h.controller.jog.isActive()).toBe(false);
    expect(cancels(machine.lines)).toBe(0);
  });

  it('the machine leaving Idle/Jog (Hold) cancels', async () => {
    await ready();
    start();
    h.takeWire();
    h.receive('<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>');
    await advance(20);
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
  });
});

describe('dead-man watchdog', () => {
  it('keeps the jog alive while heartbeats and status reports arrive', async () => {
    await ready();
    start();
    const { id } = h.controller.jog.active;
    const machine = createMachine({ axis: 'y', position: 0, speed: 20 });
    await machine.run(3000, { id });
    expect(cancels(machine.lines)).toBe(0);
    expect(h.controller.jog.isActive(id)).toBe(true);
  });

  it('cancels exactly once when the heartbeat stops for more than 300 ms', async () => {
    await ready();
    start();
    const { id } = h.controller.jog.active;
    const machine = createMachine({ axis: 'y', position: 0, speed: 20 });
    await machine.run(200, { id });
    h.takeWire();
    await machine.run(240); // 240 ms silent: still alive
    expect(cancels(machine.lines)).toBe(0);
    await machine.run(120); // > 300 ms
    expect(cancels(machine.lines)).toBe(1);
    expect(machine.lines.filter(l => l === 'G4P0\n')).toHaveLength(1);
    expect(h.controller.jog.isActive()).toBe(false);
    machine.lines.length = 0;
    await machine.run(2000);
    expect(machine.lines.filter(l => l !== '?')).toEqual([]); // only the poller's status queries
  });

  it('no status report for 500 ms cancels the session', async () => {
    await ready();
    start();
    const { id } = h.controller.jog.active;
    const machine = createMachine({ axis: 'y', position: 0, speed: 20 });
    await machine.run(400, { id });
    await machine.run(700, { id, status: false });
    expect(cancels(machine.lines)).toBe(1);
  });

  it('a heartbeat with a wrong id does not keep the session alive', async () => {
    await ready();
    start();
    const machine = createMachine({ axis: 'y', position: 0, speed: 20 });
    await machine.run(200);
    beat('nope');
    await machine.run(150);
    expect(cancels(machine.lines)).toBe(1);
  });

  it('runs no timer without a session or a cancel in progress', async () => {
    await ready();
    start();
    h.controller.jog.cancel('test');
    h.receive('ok');
    await advance(100);
    expect(h.controller.jog.timer).toBeNull();
  });
});

describe('cancel paths and the G4P0 sync (B17.2)', () => {
  it('jog:cancel with the id sends 0x85 and G4P0 at once and ends the session', async () => {
    await ready();
    const { id } = start().mock.calls[0][1];
    h.takeWire();
    h.controller.clientCommand(owner, 'jog:cancel', { id });
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    await advance(1000);
    expect(h.takeWire()).toEqual([]);
  });

  it('jog:cancel with a stale id does nothing', async () => {
    await ready();
    start();
    h.takeWire();
    const ack = jest.fn();
    h.controller.clientCommand(owner, 'jog:cancel', { id: 'stale' }, ack);
    expect(ack).toHaveBeenCalledWith(null, { cancelled: false });
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.jog.isActive()).toBe(true);
  });

  it('a plain jogCancel ends the session without a second 0x85', async () => {
    await ready();
    start();
    h.takeWire();
    h.controller.command('jogCancel');
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    await advance(1000);
    expect(h.takeWire()).toEqual([]);
  });

  it('jogCancel still drops queued $J= lines', async () => {
    await ready();
    h.controller.command('gcode', ['G4 P1', '$J=G91 G21 X1 F100']);
    h.takeWire();
    h.controller.command('jogCancel');
    expect(h.controller.feeder.size()).toBe(0);
  });

  it('a new jog is refused until the ok of G4P0 came back and the machine left Jog', async () => {
    await ready();
    const { id } = start().mock.calls[0][1];
    h.controller.clientCommand(owner, 'jog:cancel', { id });
    h.takeWire();
    expect(h.controller.jog.isStopping()).toBe(true);

    let ack = start();
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_STOPPING' });
    expect(h.takeWire()).toEqual([]);

    h.receive('ok'); // G4P0
    h.receive(IDLE);
    await advance(20);
    expect(h.controller.jog.isStopping()).toBe(false);
    ack = start();
    expect(ack).toHaveBeenCalledWith(null, { id: expect.any(String) });
  });

  it('an ok while the machine still reports Jog does not release the new jog yet', async () => {
    await ready();
    const { id } = start().mock.calls[0][1];
    h.controller.clientCommand(owner, 'jog:cancel', { id });
    h.receive('ok');
    h.receive(JOG);
    await advance(20);
    expect(h.controller.jog.isStopping()).toBe(true);
    h.receive(IDLE);
    await advance(20);
    expect(h.controller.jog.isStopping()).toBe(false);
  });

  it('without an answer to G4P0 the next jog is accepted after the timeout', async () => {
    await ready();
    const { id } = start().mock.calls[0][1];
    h.controller.clientCommand(owner, 'jog:cancel', { id });
    await advance(JOG_CANCEL_SYNC_TIMEOUT_MS - 100);
    expect(h.controller.jog.isStopping()).toBe(true);
    await advance(200);
    expect(h.controller.jog.isStopping()).toBe(false);
    expect(start()).toHaveBeenCalledWith(null, { id: expect.any(String) });
  });

  it('a start while a session runs stops that one and is refused itself (press again)', async () => {
    await ready();
    const first = start().mock.calls[0][1].id;
    h.takeWire();
    const ack = start({ axes: { x: 1 }, feedrate: 500 });
    expect(ack.mock.calls[0][0]).toMatchObject({ code: 'ERR_JOG_STOPPING' });
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    expect(h.controller.jog.isActive(first)).toBe(false);
  });

  it('the pending reply of a dropped $J= line does not block the feeder after a cancel (the frozen control)', async () => {
    await ready();
    h.controller.command('gcode', '$J=G91 G21 X1 F100'); // goes out, its ok never comes (flushed by Grbl)
    h.controller.command('gcode', 'G4 P1'); // waits behind it
    h.takeWire();
    h.controller.command('jogCancel');
    h.receive('ok'); // G4P0
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n', 'G4 P1\n']);
    h.receive('ok'); // G4 P1
    h.controller.command('gcode', 'G0 X1');
    expect(h.takeWire()).toEqual(['G0 X1\n']);
  });

  it('the owning socket leaving cancels the jog immediately', async () => {
    await ready();
    start();
    h.takeWire();
    h.controller.removeConnection(owner);
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
    await advance(1000);
    expect(h.takeWire()).toEqual([]);
  });

  it('another socket leaving does not cancel the jog', async () => {
    await ready();
    const other = createSocket('socket-2');
    h.controller.addConnection(other);
    start();
    h.takeWire();
    h.controller.removeConnection(other);
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.jog.isActive()).toBe(true);
  });

  it('the last jog owner leaving while the machine is in Jog cancels, even after its session ended', async () => {
    await ready();
    start();
    h.controller.jog.end(); // session gone, machine still moving
    h.receive(JOG);
    await h.tick(1);
    h.takeWire();
    h.controller.removeConnection(owner);
    expect(h.takeWire()).toEqual(['\x85', 'G4P0\n']);
  });

  it('a leaving socket that did not jog does not cancel a jog in progress', async () => {
    await ready();
    const other = createSocket('socket-2');
    h.controller.addConnection(other);
    start();
    h.controller.jog.end();
    h.receive(JOG);
    await h.tick(1);
    h.takeWire();
    h.controller.removeConnection(other);
    expect(h.takeWire()).toEqual([]);
  });

  it('destroying the controller stops the watchdog', async () => {
    await ready();
    start();
    h.controller.jog.destroy();
    expect(h.controller.jog.timer).toBeNull();
  });
});
