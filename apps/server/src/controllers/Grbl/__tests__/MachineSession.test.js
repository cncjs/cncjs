/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// PLAN 2.4: server-side normalization. `machine:state` {seq, state} next to the legacy events.
import { createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';
import {
  advance,
  createHarness,
  createSocket,
  destroyHarness,
  startClock,
  stopClock,
} from './helpers/grblHarness';
import ClientHub from '../ClientHub';
import MachineSession from '../MachineSession';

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

const machineEvents = (socket) => socket.only('machine:state');

describe('MachineSession (unit, with a hub)', () => {
  const build = () => {
    const hub = new ClientHub();
    const socket = createSocket('s1', { machine: true });
    hub.add(socket);
    const session = new MachineSession(hub);
    return { hub, socket, session };
  };

  it('publishes the first change at once (leading) and coalesces a burst into one trailing publish', async () => {
    const { hub, socket } = build();
    hub.broadcast('workflow:state', 'running'); // leading
    expect(machineEvents(socket)).toHaveLength(1);

    hub.broadcast('workflow:state', 'paused');
    hub.broadcast('workflow:state', 'running');
    hub.broadcast('workflow:state', 'paused');
    expect(machineEvents(socket)).toHaveLength(1);

    await advance(99);
    expect(machineEvents(socket)).toHaveLength(1);
    await advance(1);
    const published = machineEvents(socket);
    expect(published).toHaveLength(2);
    expect(published[1][1].state.workflow.state).toBe('paused');
    expect(published[1][1].seq).toBe(4);
  });

  it('does not publish when nothing changed and keeps quiet after a quiet window', async () => {
    const { hub, socket } = build();
    hub.broadcast('workflow:state', 'idle'); // reducer: same state
    hub.broadcast('serialport:read', 'ok'); // not a machine event
    await advance(500);
    expect(machineEvents(socket)).toHaveLength(0);
  });

  it('opens a new leading window once the throttle window elapsed', async () => {
    const { hub, socket } = build();
    hub.broadcast('workflow:state', 'running');
    await advance(150);
    hub.broadcast('workflow:state', 'paused');
    expect(machineEvents(socket)).toHaveLength(2);
  });

  it('seq grows by one per state change, never repeats and never goes back', async () => {
    const { hub, socket } = build();
    ['running', 'paused', 'running', 'idle'].forEach((s) => hub.broadcast('workflow:state', s));
    await advance(100);
    hub.broadcast('workflow:state', 'paused');
    await advance(100);
    const seqs = machineEvents(socket).map(e => e[1].seq);
    expect(seqs).toEqual([1, 4, 5]);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('publishes serialport:open/close at once, inside the window, and behind the legacy event', () => {
    const { hub, socket } = build();
    hub.broadcast('workflow:state', 'running');
    hub.broadcast('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    const names = socket.events.map(e => e[0]);
    expect(names).toEqual(['workflow:state', 'machine:state', 'serialport:open', 'machine:state']);
    hub.broadcast('serialport:close', { port: '/dev/x', inuse: false });
    const last = machineEvents(socket).pop()[1];
    expect(last.state.connection.isOpen).toBe(false);
    expect(last.seq).toBe(3);
    expect(socket.events.slice(-2).map(e => e[0])).toEqual(['serialport:close', 'machine:state']);
  });

  it('feeds the reducer with the wire copy of the arguments (later mutations do not leak)', () => {
    const { hub, session } = build();
    const raw = { status: { activeState: 'Idle', mpos: { x: '1.000', y: '0.000', z: '0.000' }, wpos: { x: '1.000', y: '0.000', z: '0.000' } }, parserstate: { modal: {} } };
    hub.broadcast('controller:state', 'Grbl', raw);
    raw.status.activeState = 'Run';
    expect(session.state.controller.raw.status.activeState).toBe('Idle');
  });

  it('destroy() stops the pending trailing publish and unsubscribes', async () => {
    const { hub, socket, session } = build();
    hub.broadcast('workflow:state', 'running');
    hub.broadcast('workflow:state', 'paused');
    session.destroy();
    await advance(500);
    expect(machineEvents(socket)).toHaveLength(1);
    hub.broadcast('workflow:state', 'running');
    expect(machineEvents(socket)).toHaveLength(1);
  });
});

describe('GrblController machine session', () => {
  it('works with zero sockets attached and hands out the current snapshot on attach', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.receive('<Idle|MPos:1.000,2.000,3.000|FS:0,0|WCO:1.000,1.000,1.000>');
    await h.tick(1);

    const { seq, state } = h.controller.machine.snapshot();
    expect(seq).toBeGreaterThan(0);
    expect(state.connection).toMatchObject({ isOpen: true, port: '/dev/ttyFAKE', controllerType: 'Grbl' });
    expect(state.status.activeState).toBe('Idle');
    expect(state.status.machinePosition).toMatchObject({ x: 1, y: 2, z: 3 });
    expect(state.status.workPosition).toMatchObject({ x: 0, y: 1, z: 2 });

    const late = createSocket('late', { machine: true });
    h.controller.addConnection(late);
    const names = late.events.map(e => e[0]);
    expect(names[0]).toBe('serialport:open');
    expect(names[names.length - 1]).toBe('machine:state');
    expect(late.events[0][1].capabilities).toEqual(['machine:state', 'jog:start']);
    expect(machineEvents(late)).toHaveLength(1);
    // The replay feeds feeder/sender into the session first, so the snapshot supersedes the earlier one
    const after = h.controller.machine.snapshot();
    expect(after.seq).toBeGreaterThanOrEqual(seq);
    expect(machineEvents(late)[0][1]).toEqual({ seq: after.seq, state: JSON.parse(JSON.stringify(after.state)) });
    expect(machineEvents(late)[0][1].state.feeder).not.toBeNull();
  });

  it('sends a snapshot to a socket attaching to a closed controller (isOpen false)', async () => {
    h = await createHarness({ open: false, attach: false });
    const s = createSocket('s', { machine: true });
    h.controller.addConnection(s);
    const snaps = machineEvents(s);
    expect(snaps).toHaveLength(1);
    expect(snaps[0][1].state.connection.isOpen).toBe(false);
    expect(snaps[0][1].state.workflow.state).toBe('idle');
    expect(s.events.map(e => e[0])).not.toContain('serialport:open');
  });

  it('keeps WCO across reports that omit it (state owned by the server without clients)', async () => {
    h = await createHarness({ ready: true, attach: false });
    h.receive('<Idle|MPos:10.000,0.000,0.000|FS:0,0|WCO:2.000,0.000,0.000>');
    await h.tick(1);
    h.receive('<Idle|MPos:11.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    expect(h.controller.machine.state.status.workPosition.x).toBe(9);
  });

  it('bursts of status reports coalesce: at most one publish per 100 ms window', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    const times = [];
    const seqs = [];
    h.controller.hub.add({
      id: 'timed',
      emit: (name, payload) => {
        if (name === 'machine:state') {
          times.push(Date.now());
          seqs.push(payload.seq);
        }
      },
    });
    await advance(1000); // quiet
    for (let i = 0; i < 40; i++) {
      h.receive(`<Run|MPos:${i}.000,0.000,0.000|FS:100,0>`);
      await advance(20); // faster than the 250 ms tick: ticks see several reports at once
    }
    await advance(500);
    expect(seqs.length).toBeGreaterThan(2);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    // never faster than the 100 ms window (the two serialport-free publishes can be at most as close as the window)
    times.slice(1).forEach((t, i) => expect(t - times[i]).toBeGreaterThanOrEqual(100));
  });

  it('serialport:close resets the state and publishes it; seq keeps growing', async () => {
    h = await createHarness({ ready: true });
    const s = createSocket('m', { machine: true });
    h.controller.hub.add(s);
    h.receive('<Idle|MPos:1.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    const before = h.controller.machine.seq;
    h.controller.close(jest.fn());
    await advance(10);
    const last = machineEvents(s).pop()[1];
    expect(last.state).toEqual(JSON.parse(JSON.stringify(createInitialMachineState())));
    expect(last.seq).toBeGreaterThan(before);
  });

  it('legacy events are untouched: machine:state is additional', async () => {
    h = await createHarness({ ready: true });
    const legacy = createSocket('l'); // does not record machine:state
    const both = createSocket('b', { machine: true });
    h.controller.hub.add(legacy);
    h.controller.hub.add(both);
    h.receive('<Idle|MPos:1.000,0.000,0.000|FS:0,0>');
    await h.tick(1);
    expect(both.events.filter(e => e[0] !== 'machine:state')).toEqual(legacy.events);
  });
});

describe('equivalence: server-normalized state == client reducer over the legacy events', () => {
  const lines = [
    '<Idle|MPos:10.000,20.000,30.000|FS:0,0|WCO:1.000,2.000,3.000>',
    '<Run|MPos:11.000,20.000,30.000|FS:500,12000|Ov:120,50,80|Bf:15,127>',
    '<Hold:0|MPos:11.500,20.000,30.000|FS:0,0|Pn:XP|A:SFM>',
    '<Door:1|MPos:11.500,20.000,30.000|FS:0,0>',
    '<Alarm|MPos:0.000,0.000,0.000|FS:0,0>',
    '<Jog|MPos:12.000,22.000,30.000|FS:1000,0|Ln:42>',
    '<Idle|MPos:12.000,22.000,30.000|FS:0,0>',
    'ok',
    '$13=1',
    '$22=1',
    '$130=300.000',
    '[G54:0.000,0.000,0.000]',
    'error:9',
    'ALARM:1',
  ];

  it('at every machine:state the store equals the reducer applied to all legacy events so far', async () => {
    h = await createHarness({ attach: false });
    const s = createSocket('eq', { machine: true });
    h.controller.addConnection(s);
    await h.boot();
    h.controller.command('gcode:load', 'a.nc', 'G0 X1\nG1 X2 F100\n');
    await advance(0);
    for (const line of lines) {
      h.receive(line);
      await h.tick(1);
    }
    h.controller.command('gcode:start');
    await h.tick(2);
    h.controller.command('gcode:pause');
    await h.tick(1);
    h.controller.command('gcode:stop', { force: true });
    await h.tick(2);

    let client = createInitialMachineState();
    let compared = 0;
    s.events.forEach(([name, ...args]) => {
      if (name === 'machine:state') {
        const [{ state }] = args;
        expect(state).toEqual(JSON.parse(JSON.stringify(client)));
        compared += 1;
      } else if (['serialport:open', 'serialport:close', 'controller:state', 'controller:settings',
        'workflow:state', 'sender:status', 'feeder:status', 'controller:health'].includes(name)) {
        client = reduceMachineEvent(client, name, ...args);
      }
    });
    expect(compared).toBeGreaterThan(5);
    // And the final server state equals the final client state
    await advance(200);
    expect(JSON.parse(JSON.stringify(h.controller.machine.state))).toEqual(JSON.parse(JSON.stringify(client)));
  });

  it('the golden runner line table normalizes the same way on both sides', async () => {
    // eslint-disable-next-line global-require
    const table = require('./golden/runner-line-table.json');
    h = await createHarness({ ready: true, attach: false });
    const s = createSocket('gold', { machine: true });
    h.controller.addConnection(s);
    let checked = 0;
    for (const entry of table) {
      h.receive(entry.line);
      await h.tick(1);
      await advance(100);
      let client = createInitialMachineState();
      s.events.forEach(([name, ...args]) => {
        if (name !== 'machine:state' && ['serialport:open', 'serialport:close', 'controller:state', 'controller:settings',
          'workflow:state', 'sender:status', 'feeder:status', 'controller:health'].includes(name)) {
          client = reduceMachineEvent(client, name, ...args);
        }
      });
      expect(JSON.parse(JSON.stringify(h.controller.machine.state))).toEqual(JSON.parse(JSON.stringify(client)));
      checked += 1;
    }
    expect(checked).toBe(table.length);
  });
});
