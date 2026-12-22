/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// Characterization tests (plan 2.6.0): the bytes the controller writes to the port for the
// commands clients send today, in order. Complements GrblController.test.js, which tests the
// individual handlers; here the focus is the exact wire output and its side effects.
import logger from '../../../lib/logger';
import {
  createHarness,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  advance,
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

const ready = async (options) => {
  h = await createHarness({ ready: true, ...options });
  h.receive(IDLE);
  await h.tick(1);
  h.takeWire();
  h.socket.clear();
  h.triggers.length = 0;
  return h;
};

const wireOf = async (cmd, ...args) => {
  await ready();
  h.controller.command(cmd, ...args);
  await advance(0);
  return h.takeWire();
};

describe('jog as the client sends it today', () => {
  it('B8: three gcode commands (G91, G0 ..., G90) are written one at a time, each after the ok of the previous', async () => {
    await ready();
    h.controller.command('gcode', 'G91');
    h.controller.command('gcode', 'G0 X1');
    h.controller.command('gcode', 'G90');
    expect(h.takeWire()).toEqual(['G91\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G0 X1\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G90\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.feeder.isPending()).toBe(false);
  });

  it('B8: the shuttle variant sends G1 with feedrate between G91 and G90 in order', async () => {
    await ready();
    h.controller.command('gcode', 'G91');
    h.controller.command('gcode', 'G1 F500 X0.5');
    h.controller.command('gcode', 'G90');
    h.receive('ok', 'ok');
    expect(h.takeWire()).toEqual(['G91\n', 'G1 F500 X0.5\n', 'G90\n']);
  });

  it('B8: an error reply also releases the next line, and a new command after the last ok is written at once', async () => {
    await ready();
    h.controller.command('gcode', 'G91');
    h.controller.command('gcode', 'G0 X1');
    h.receive('error:3');
    expect(h.takeWire()).toEqual(['G91\n', 'G0 X1\n']);
    h.receive('ok');
    h.controller.command('gcode', 'G90');
    expect(h.takeWire()).toEqual(['G90\n']);
  });

  it('B8: $J= jog lines are serialized too; jogCancel (0x85) goes out at once and drops the queued jog lines', async () => {
    await ready();
    h.controller.command('gcode', '$J=G91 X1 F500');
    h.controller.command('gcode', '$J=G91 X1 F500');
    h.controller.command('gcode', '$J=G91 X1 F500');
    h.controller.command('gcode', 'G4 P1');
    expect(h.takeWire()).toEqual(['$J=G91 X1 F500\n']);
    h.controller.command('jogCancel');
    expect(h.takeWire().map(visible)).toEqual(['\\x85', 'G4P0\\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G4 P1\n']); // only the non-jog line survives
  });

  it('B8: realtime commands bypass a pending MDI line', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1');
    h.takeWire();
    h.controller.command('feedhold');
    h.controller.command('cyclestart');
    h.controller.command('feedOverride', 10);
    h.controller.command('statusreport');
    expect(h.takeWire().map(visible)).toEqual(['!', '~', '\\x91', '?']);
  });

  it('B8: an alarm drops the wait for the reply, so MDI works again after unlock', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1');
    h.takeWire();
    h.receive('ALARM:1');
    expect(h.controller.feeder.isPending()).toBe(false);
    h.receive('[MSG:Caution: Unlocked]', 'ok', '<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    h.takeWire();
    h.controller.command('gcode', 'G0 X2');
    expect(h.takeWire()).toEqual(['G0 X2\n']);
  });

  it('the oks of the serialized commands are echoed one by one', async () => {
    await ready();
    h.controller.command('gcode', 'G91');
    h.controller.command('gcode', 'G0 X1');
    h.controller.command('gcode', 'G90');
    h.receive('ok', 'ok', 'ok');
    expect(h.socket.only('serialport:read').map(e => e[1])).toEqual(['ok', 'ok', 'ok']);
  });

  it('jogCancel writes the 0x85 real-time byte without newline', async () => {
    expect((await wireOf('jogCancel')).map(visible)).toEqual(['\\x85', 'G4P0\\n']); // G4P0 syncs the cancel
  });
});

describe('real-time and line commands', () => {
  it.each([
    ['feedhold', '!', ['feedhold']],
    ['cyclestart', '~', ['cyclestart']],
    ['statusreport', '?', []],
    ['homing', '$H\n', ['homing']],
    ['sleep', '$SLP\n', ['sleep']],
    ['unlock', '$X\n', []],
  ])('%s writes %j', async (cmd, bytes, triggers) => {
    const wire = await wireOf(cmd);
    expect(wire).toEqual([bytes]);
    expect(h.triggers).toEqual(triggers);
  });

  it('reset stops the workflow, empties the feeder and writes ^X', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.controller.feeder.feed(['G0 X5', 'G0 X6']);
    h.takeWire();
    h.socket.clear();
    h.controller.command('reset');
    expect(h.takeWire().map(visible)).toEqual(['\\x18']);
    expect(h.controller.workflow.state).toBe('idle');
    expect(h.controller.feeder.size()).toBe(0);
    expect(h.socket.names()).toEqual(['workflow:state', 'serialport:write']);
  });

  it('statusreport flags the next status report to be echoed, once', async () => {
    await ready();
    h.controller.command('statusreport');
    expect(h.controller.actionMask.replyStatusReport).toBe(true);
    h.receive(IDLE);
    expect(h.controller.actionMask.replyStatusReport).toBe(false);
  });

  it('client writes announce serialport:write with source "client"', async () => {
    await ready();
    h.controller.command('homing');
    expect(h.socket.events).toEqual([['serialport:write', '$H\n', { source: 'client' }]]);
  });

  it('writes nothing and announces nothing on a closed port', async () => {
    await ready();
    h.connection.port.isOpen = false;
    h.controller.command('homing');
    h.controller.command('feedhold');
    expect(h.wire).toEqual([]);
    expect(h.socket.events).toEqual([]);
  });

  it('writeln sends real-time commands, including extended ASCII, without a newline', async () => {
    await ready();
    ['!', '~', '?', '\x18', '\x90', '\x9d'].forEach(c => h.controller.writeln(c));
    h.controller.writeln('$$');
    expect(h.takeWire().map(visible)).toEqual(['!', '~', '?', '\\x18', '\\x90', '\\x9d', '$$\\n']);
  });

  it('unknown commands are logged and ignored', async () => {
    const wire = await wireOf('does:not:exist');
    expect(wire).toEqual([]);
    expect(logger('controller:Grbl').error).toHaveBeenCalledWith('Unknown command: does:not:exist');
  });

  it('deprecated aliases (start/stop/pause/resume) warn and delegate', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1');
    h.controller.command('start');
    expect(h.controller.workflow.state).toBe('running');
    h.controller.command('pause');
    expect(h.controller.workflow.state).toBe('paused');
    h.controller.command('resume');
    expect(h.controller.workflow.state).toBe('running');
    h.controller.command('stop');
    expect(h.controller.workflow.state).toBe('idle');
    expect(logger('controller:Grbl').warn).toHaveBeenCalledTimes(4);
  });
});

describe('overrides', () => {
  const table = [
    ['feedOverride', 0, '\x90'], ['feedOverride', 10, '\x91'], ['feedOverride', -10, '\x92'],
    ['feedOverride', 1, '\x93'], ['feedOverride', -1, '\x94'],
    ['spindleOverride', 0, '\x99'], ['spindleOverride', 10, '\x9a'], ['spindleOverride', -10, '\x9b'],
    ['spindleOverride', 1, '\x9c'], ['spindleOverride', -1, '\x9d'],
    ['rapidOverride', 0, '\x95'], ['rapidOverride', 100, '\x95'], ['rapidOverride', 50, '\x96'],
    ['rapidOverride', 25, '\x97'],
  ];

  it.each(table)('%s(%s) writes one real-time byte', async (cmd, value, byte) => {
    const wire = await wireOf(cmd, value);
    expect(wire).toEqual([byte]);
  });

  it.each([['feedOverride', 5], ['spindleOverride', 20], ['rapidOverride', 75], ['feedOverride', '10']])(
    '%s(%j) is silently ignored', async (cmd, value) => {
      expect(await wireOf(cmd, value)).toEqual([]);
    }
);
});

describe('laser test', () => {
  it('lasertest:on with a duration feeds G1F1, M3S<power>, G4P<seconds>, M5S0 paced by ok', async () => {
    await ready();
    h.controller.command('lasertest:on', 50, 2000, 1000);
    expect(h.takeWire()).toEqual(['G1F1\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['M3S500\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G4P2\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['M5S0\n']);
  });

  it('lasertest:on without a duration leaves the laser on', async () => {
    await ready();
    h.controller.command('lasertest:on', 100);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G1F1\n', 'M3S1000\n']);
  });

  it('lasertest:off writes M5S0', async () => {
    expect(await wireOf('lasertest:off')).toEqual(['M5S0\n']);
  });
});

describe('golden: command to bytes table', () => {
  it('records wire output (with ok replies fed until the feeder drains) and triggered events', async () => {
    const commands = [
      ['gcode', 'G0 X1'],
      ['gcode', ['G91', 'G0 Y2', 'G90']],
      ['feedhold'],
      ['cyclestart'],
      ['statusreport'],
      ['homing'],
      ['unlock'],
      ['sleep'],
      ['reset'],
      ['jogCancel'],
      ['feedOverride', 10],
      ['spindleOverride', -10],
      ['rapidOverride', 50],
      ['lasertest:on', 25, 500, 255],
      ['lasertest:off'],
      ['feeder:stop'],
      ['tool:change'],
    ];
    const out = [];
    for (const [cmd, ...args] of commands) {
      await ready();
      const wire = [];
      h.controller.command(cmd, ...args);
      wire.push(...h.takeWire());
      for (let i = 0; i < 40 && h.controller.feeder.size() + (h.controller.feeder.isPending() ? 1 : 0) > 0; i++) {
        h.receive('ok');
        wire.push(...h.takeWire());
      }
      out.push({ command: [cmd, ...args], wire: wire.map(visible), triggers: h.triggers.slice(), events: h.socket.names() });
      destroyHarness(h);
    }
    expectGolden('commands-wire', out);
  });
});
