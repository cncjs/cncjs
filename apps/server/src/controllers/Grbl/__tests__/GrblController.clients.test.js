/* eslint-env jest */
// Characterization tests (plan 2.6.0): client attach / detach, what a newly attached socket
// is sent (replay order), fan-out to attached sockets, and what clients see on connection loss.
import logger from '../../../lib/logger';
import {
  createHarness,
  createSocket,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  toGoldenEvents,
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

const attachNew = (id = 'late') => {
  const socket = createSocket(id);
  h.controller.addConnection(socket);
  return socket;
};

describe('replay to a newly attached socket', () => {
  it('closed controller: only feeder, sender and workflow status (no serialport:open, no empty state)', async () => {
    h = await createHarness({ open: false, attach: false });
    const s = attachNew();
    expect(s.names()).toEqual(['feeder:status', 'sender:status', 'workflow:state']);
    expect(s.events[2]).toEqual(['workflow:state', 'idle']);
  });

  it('open controller with state and settings: open, settings, state (each followed by its legacy twin), then the statuses', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.receive('$0=10', IDLE);
    await h.tick(1);
    const s = attachNew();
    expect(s.names()).toEqual([
      'serialport:open',
      'controller:settings',
      'Grbl:settings',
      'controller:state',
      'Grbl:state',
      'feeder:status',
      'sender:status',
      'workflow:state',
    ]);
    expect(s.events[0][1]).toEqual({ port: '/dev/ttyFAKE', baudrate: 115200, controllerType: 'Grbl', inuse: true, capabilities: ['machine:state', 'jog:start'] });
  });

  it('with a program loaded, gcode:load follows sender:status and precedes workflow:state', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1', { xmax: 5 });
    const s = attachNew();
    const names = s.names();
    expect(names.slice(-3)).toEqual(['sender:status', 'gcode:load', 'workflow:state']);
    expect(s.only('gcode:load')[0]).toEqual(['gcode:load', 'job.nc', 'G0 X1\n%wait ; Wait for the planner to empty', { xmax: 5 }]);
  });

  it('B13: replays the runner\'s current state, not the copy of the last tick', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.receive(IDLE);
    await h.tick(1);
    h.receive('<Run|MPos:5.000,0.000,0.000|FS:100,0>');
    const s = attachNew();
    // the runner already knows `Run` and so does the replay (it used to say `Idle` until the next tick)
    expect(h.controller.runner.state.status.activeState).toBe('Run');
    expect(h.controller.state.status.activeState).toBe('Idle');
    expect(s.only('controller:state')[0][2].status.activeState).toBe('Run');
    expect(s.only('Grbl:state')[0][1].status.activeState).toBe('Run');
  });

  it('replays the workflow state of a running job', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1');
    h.controller.command('gcode:start');
    h.controller.command('gcode:pause');
    const s = attachNew();
    expect(s.only('workflow:state')).toEqual([['workflow:state', 'paused']]);
    expect(s.only('sender:status')[0][1]).toMatchObject({ name: 'job.nc', sent: expect.any(Number), hold: true });
  });

  it('ignores a missing socket', async () => {
    h = await createHarness({ attach: false });
    h.controller.addConnection(null);
    h.controller.removeConnection(undefined);
    expect(logger('controller:Grbl').error).toHaveBeenCalledTimes(2);
    expect(h.controller.sockets).toEqual({});
  });
});

describe('fan-out', () => {
  it('delivers every controller event to all attached sockets in attach order', async () => {
    h = await createHarness({ ready: true });
    const second = attachNew('second');
    h.socket.clear();
    second.clear();
    h.controller.command('gcode:load', 'a.nc', 'G0 X1');
    expect(h.socket.events).toEqual(second.events);
    expect(h.socket.names()).toEqual(['gcode:load']);
  });

  it('stops delivering to a detached socket and tolerates unknown ids', async () => {
    h = await createHarness({ ready: true });
    const second = attachNew('second');
    second.clear();
    h.controller.removeConnection(second);
    h.controller.removeConnection({ id: 'never-attached' });
    h.controller.command('gcode:load', 'a.nc', 'G0 X1');
    expect(second.events).toEqual([]);
    expect(Object.keys(h.controller.sockets)).toEqual(['socket-1']);
  });

  it('attaching the same socket id twice replaces the first and replays again', async () => {
    h = await createHarness({ ready: true });
    const a = attachNew('dup');
    const b = attachNew('dup');
    a.clear();
    b.clear();
    h.controller.command('gcode:unload');
    expect(a.events).toEqual([]);
    expect(b.names()).toContain('gcode:unload');
  });

  it('a controller without clients still runs (events are dropped silently)', async () => {
    h = await createHarness({ ready: true, attach: false });
    expect(() => h.controller.command('gcode:unload')).not.toThrow();
  });

  it('sockets are not told about the machine going away other than serialport:close (connection loss)', async () => {
    h = await createHarness({ ready: true });
    const second = attachNew('second');
    h.socket.clear();
    second.clear();
    h.connection.lose();
    expect(h.socket.names()).toEqual(['serialport:close']);
    expect(second.names()).toEqual(['serialport:close']);
    expect(h.controller.sockets).toEqual({});
  });

  it('after connection loss a late addConnection can no longer replay (controller is destroyed)', async () => {
    h = await createHarness({ ready: true });
    h.connection.lose();
    // CURRENT BEHAVIOUR (bug?): destroy() nulls feeder/sender/workflow; addConnection tolerates that
    // for the guarded sections and only sends nothing, but `status` would throw.
    const s = attachNew('late');
    expect(s.events).toEqual([]);
    expect(() => h.controller.status).toThrow();
  });
});

describe('golden: attach and detach during a job', () => {
  it('socket event sequences for two clients', async () => {
    h = await createHarness({ ready: true, attach: false });
    const out = [];
    const record = (label, ...sockets) => {
      out.push({
        step: label,
        sockets: Object.fromEntries(sockets.map(s => [s.id, toGoldenEvents(s.events.splice(0))])),
      });
    };

    h.receive('$0=10', IDLE);
    await h.tick(1);
    const a = attachNew('A');
    record('A attaches to an idle machine', a);

    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.receive('ok');
    await h.tick(1);
    record('job started (A only)', a);

    const b = attachNew('B');
    record('B attaches mid-job', a, b);

    h.controller.command('gcode:pause');
    h.controller.removeConnection(a);
    h.controller.command('gcode:resume');
    await h.tick(1);
    record('A detached, pause + resume', a, b);

    expectGolden('clients-attach-detach', out);
  });
});
