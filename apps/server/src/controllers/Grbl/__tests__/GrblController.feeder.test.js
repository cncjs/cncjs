/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// Characterization tests (plan 2.6.0): feeder (MDI / macros) and the two line filters.
// The feeder dataFilter and the sender dataFilter duplicate the %msg / %wait / expression /
// M0 / M1 / M6 logic. The equivalence table below records, for the same input line and
// tool change policy, what each filter returns and which side effects it has, so a later
// de-duplication can prove it preserved both.
import {
  createHarness,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  visible,
} from './helpers/grblHarness';
import {
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
} from '../../constants';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

const IDLE = '<Idle|MPos:10.000,20.000,30.000|FS:0,0>';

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

describe('MDI through the feeder', () => {
  it('writes one line at a time, advancing on each ok', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1\nG0 X2\r\nG0 X3');
    expect(h.takeWire()).toEqual(['G0 X1\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G0 X2\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G0 X3\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual([]);
    expect(h.controller.feeder.isPending()).toBe(false);
  });

  it('accepts arrays and drops blank lines', async () => {
    await ready();
    h.controller.command('gcode', ['G91', '', '  ', 'G0 X1']);
    expect(h.takeWire()).toEqual(['G91\n']);
    expect(h.controller.feeder.size()).toBe(1);
  });

  it('echoes `ok` to clients and announces each line as serialport:write with source "feeder"', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1');
    h.receive('ok');
    const [write, read] = h.socket.events;
    expect(write[0]).toBe('serialport:write');
    expect(write[1]).toBe('G0 X1\n');
    expect(write[2].source).toBe('feeder');
    expect(read).toEqual(['serialport:read', 'ok']);
  });

  it('B10: the serialport:write context only carries what clients use (source, __sender__), not the expression context', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1', { xmax: 5, __sender__: 'console-1' });
    expect(h.socket.events[0][2]).toEqual({ __sender__: 'console-1', source: 'feeder' });
    h.receive('ok');
    h.controller.command('gcode', 'G0 X2');
    expect(h.socket.only('serialport:write')[1][2]).toEqual({ source: 'feeder' });
  });

  it('B10: the same holds for raw client writes', async () => {
    await ready();
    h.controller.write('$$\n', { __sender__: 'c', secret: 1 });
    expect(h.socket.events[0]).toEqual(['serialport:write', '$$\n', { __sender__: 'c', source: 'client' }]);
  });

  it('the caller context is used for bounding box variables', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X[xmax]', { xmax: 42 });
    expect(h.takeWire()).toEqual(['G0 X42\n']);
  });

  it('statuses: feeder:status is emitted on the following tick with the queue length', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1\nG0 X2\nG0 X3');
    await h.tick(1);
    expect(h.socket.only('feeder:status')).toEqual([
      ['feeder:status', { hold: false, holdReason: null, queue: 2, pending: true, changed: false }],
    ]);
  });

  it('is reset (queue dropped, nothing written) when the machine is in alarm', async () => {
    await ready();
    h.receive('ALARM:1');
    h.controller.feeder.feed(['G0 X1']);
    h.controller.feeder.next();
    expect(h.wire).toEqual([]);
    expect(h.controller.feeder.size()).toBe(0);
    expect(h.controller.feeder.isPending()).toBe(false);
  });

  it('does not write when the port is closed', async () => {
    await ready();
    h.connection.port.isOpen = false;
    h.controller.command('gcode', 'G0 X1');
    expect(h.wire).toEqual([]);
  });

  it('error replies are echoed and advance the feeder', async () => {
    await ready();
    h.controller.command('gcode', 'G0 X1\nG0 X2');
    h.takeWire();
    h.receive('error:3');
    expect(h.socket.only('serialport:read')).toEqual([['serialport:read', 'error:3 (Invalid statement)']]);
    expect(h.takeWire()).toEqual(['G0 X2\n']);
  });

  it('feeder:feed is an alias of gcode, feeder:stop resets the queue', async () => {
    await ready();
    h.controller.command('feeder:feed', ['G0 X1', 'G0 X2'], {});
    expect(h.takeWire()).toEqual(['G0 X1\n']);
    h.controller.command('feeder:stop');
    expect(h.controller.feeder.size()).toBe(0);
    expect(h.controller.feeder.isPending()).toBe(false);
  });

  it('B9: an MDI line during a running program is rejected: nothing written, no serialport:write, the client is told', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2\nG0 X3');
    h.controller.command('gcode:start');
    h.takeWire();
    h.socket.clear();
    h.controller.command('gcode', 'G91');
    expect(h.takeWire()).toEqual([]);
    expect(h.socket.names()).toEqual(['serialport:read']);
    expect(h.socket.events[0][1]).toMatch(/^error: Cannot run G-code: a G-code program is running/);
    h.receive('ok');
    expect(h.controller.sender.state.received).toBe(1); // the ok belongs to the program
    expect(h.controller.feeder.size()).toBe(0);
  });

  it('B9: realtime commands and overrides stay allowed while the program runs', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.takeWire();
    h.controller.command('feedhold');
    h.controller.command('feedOverride', 10);
    h.controller.command('spindleOverride', -10);
    h.controller.command('rapidOverride', 50);
    h.controller.command('statusreport');
    h.controller.command('jogCancel');
    expect(h.takeWire().length).toBe(7); // ... and the G4P0 behind the jog cancel
  });

  it('B9: while paused (feed hold) MDI is still accepted and its ok is routed after the program lines', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2\nG0 X3');
    h.controller.command('gcode:start');
    h.controller.command('gcode:pause');
    h.takeWire();
    h.controller.command('gcode', 'G91');
    expect(h.takeWire()).toEqual(['G91\n']);
    const { sent } = h.controller.sender.state;
    for (let i = 0; i < sent; i++) {
      h.receive('ok'); // the program lines still in Grbl's buffer
    }
    expect(h.controller.sender.state.received).toBe(sent);
    h.socket.clear();
    h.receive('ok'); // the MDI line
    expect(h.socket.only('serialport:read')).toEqual([['serialport:read', 'ok']]);
    expect(h.controller.feeder.isPending()).toBe(false);
  });

  it('B9: user-defined event commands (e.g. "on gcode:pause") still run while a program runs', async () => {
    await ready({
      configValues: { events: [{ enabled: true, event: 'gcode:pause', trigger: 'controller', commands: 'M5' }] },
    });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.takeWire();
    h.controller.event.trigger('gcode:pause'); // what the sender filter does on M0 while running
    expect(h.takeWire()).toEqual(['M5\n']);
  });
});

describe('M0 / %msg / %wait holds in the feeder', () => {
  it('M0 is sent, then the feeder holds with the %msg text until feeder:start', async () => {
    await ready();
    h.controller.command('gcode', '%msg Check the clamp\nM0\nG0 X1');
    expect(h.takeWire()).toEqual(['M0\n']);
    expect(h.controller.feeder.state.hold).toBe(true);
    expect(h.controller.feeder.state.holdReason).toEqual({ data: 'M0', msg: 'Check the clamp' });
    h.receive('ok');
    expect(h.takeWire()).toEqual([]);

    h.controller.command('feeder:start');
    expect(h.takeWire()).toEqual(['~', 'G0 X1\n']);
    expect(h.controller.feeder.state.hold).toBe(false);
  });

  it('feeder:start does nothing while a program is running', async () => {
    await ready();
    h.controller.command('gcode:load', 'job.nc', 'G0 X1');
    h.controller.command('gcode:start');
    h.takeWire();
    h.controller.command('feeder:start');
    expect(h.wire).toEqual([]);
  });

  it('B7: %wait becomes a dwell and holds the FEEDER (not the sender) until the dwell is acknowledged', async () => {
    await ready();
    h.controller.command('gcode', '%wait 2\nG0 X1');
    expect(h.takeWire()).toEqual(['G4 P2\n']);
    expect(h.controller.feeder.state.hold).toBe(true);
    expect(h.controller.feeder.state.holdReason).toEqual({ data: '%wait', msg: '%wait 2' });
    expect(h.controller.sender.state.hold).toBe(false);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G0 X1\n']);
    expect(h.controller.feeder.state.hold).toBe(false);
  });

  it('B7: an error reply to the dwell also releases the feeder; an M0 hold is not released by ok', async () => {
    await ready();
    h.controller.command('gcode', '%wait\nG0 X1');
    h.takeWire();
    h.receive('error:3');
    expect(h.takeWire()).toEqual(['G0 X1\n']);
    expect(h.controller.feeder.state.hold).toBe(false);

    h.receive('ok');
    h.controller.command('gcode', 'M0\nG0 X2');
    h.takeWire();
    h.receive('ok');
    expect(h.controller.feeder.state.hold).toBe(true);
    expect(h.takeWire()).toEqual([]);
  });
});

describe('macros', () => {
  const macros = [
    { id: 'm1', name: 'Zero XY', content: 'G10 L20 P1 X0 Y0\n%_x=posx\nG0 X[_x + 1]' },
  ];

  it('macro:run feeds the macro content, evaluating % assignments and expressions', async () => {
    await ready({ configValues: { macros } });
    const callback = jest.fn();
    h.controller.command('macro:run', 'm1', {}, callback);
    expect(h.triggers).toContain('macro:run');
    expect(h.takeWire()).toEqual(['G10 L20 P1 X0 Y0\n']);
    h.receive('ok');
    expect(h.takeWire()).toEqual(['G0 X11\n']); // `%_x=posx` consumed no ok
    expect(callback).toHaveBeenCalledWith(null);
  });

  it('B11: macro:run with an unknown id calls back with an error and writes nothing', async () => {
    await ready({ configValues: { macros } });
    const callback = jest.fn();
    h.controller.command('macro:run', 'nope', {}, callback);
    expect(callback).toHaveBeenCalledWith({ code: 'ERR_MACRO_NOT_FOUND', message: 'Cannot find the macro: id=nope' });
    expect(h.wire).toEqual([]);
    expect(h.triggers).not.toContain('macro:run');
  });

  it('B9: macro:run during a running program calls back with an error and writes nothing', async () => {
    await ready({ configValues: { macros } });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.takeWire();
    const callback = jest.fn();
    h.controller.command('macro:run', 'm1', {}, callback);
    expect(callback.mock.calls[0][0].code).toBe('ERR_WORKFLOW_RUNNING');
    expect(h.wire).toEqual([]);
    expect(h.triggers).not.toContain('macro:run');
  });

  it('D3: raw client writes are rejected while a program runs; realtime commands still pass', async () => {
    await ready({ configValues: { macros } });
    h.controller.command('gcode:load', 'job.nc', 'G0 X1\nG0 X2');
    h.controller.command('gcode:start');
    h.takeWire();
    h.controller.clientWriteln('$$');
    h.controller.clientWrite('G0 X5\n');
    expect(h.wire).toEqual([]);
    h.controller.clientWrite('!');
    h.controller.clientWriteln('~');
    expect(h.takeWire()).toEqual(['!', '~']);
  });

  it('D3: raw client writes pass through when no program runs', async () => {
    await ready({ configValues: { macros } });
    h.takeWire();
    h.controller.clientWriteln('$$');
    expect(h.takeWire()).toEqual(['$$\n']);
  });

  it('macro:load loads the macro as a program', async () => {
    await ready({ configValues: { macros } });
    const callback = jest.fn();
    h.controller.command('macro:load', 'm1', {}, callback);
    expect(h.triggers).toContain('macro:load');
    expect(h.controller.sender.state.name).toBe('Zero XY');
    expect(callback).toHaveBeenCalledWith(null, expect.objectContaining({ name: 'Zero XY' }));
  });
});

describe('golden: feeder vs sender line filter equivalence', () => {
  const lines = [
    'G0 X1',
    '  G1 X1.5  Y2 ; trailing comment ',
    '(only a comment)',
    '',
    'M0',
    'M1 ; optional stop',
    'M6 T1',
    'T2 M6',
    'G0 X0 M6 T3',
    '%msg Hello world',
    '%wait',
    '%wait 2',
    '%_x=posx',
    'G0 X[posx + 1] Y[mposy]',
    'G0 X[_unset]',
  ];
  const policies = {
    ignore: TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
    send: TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
    manualWcs: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
    manualTlo: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
    manualCustom: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
  };

  const apply = async (which, line, policy) => {
    h = await createHarness({
      ready: true,
      configValues: {
        'tool.toolChangePolicy': policy,
        'tool.toolProbeCustomCommands': 'G38.2 Z-10 F10',
      },
    });
    h.receive(IDLE);
    h.controller.sender.load('x.nc', 'G0 X0\nG0 X1');
    h.controller.workflow.start();
    h.takeWire();
    h.triggers.length = 0;
    const filter = which === 'feeder' ? h.controller.feeder.dataFilter : h.controller.sender.dataFilter;
    const out = filter(line, {});
    const result = {
      out,
      feederHold: h.controller.feeder.state.hold ? h.controller.feeder.state.holdReason : false,
      workflow: h.controller.workflow.state,
      senderHold: h.controller.sender.state.hold ? h.controller.sender.state.holdReason : false,
      triggers: h.triggers.slice(),
      feederQueue: h.controller.feeder.size(),
      pendingMessage: h.controller.messageSlot.value,
    };
    destroyHarness(h);
    return result;
  };

  it('records every (filter, policy, line) combination', async () => {
    const table = [];
    for (const line of lines) {
      for (const [policyName, policy] of Object.entries(policies)) {
        // Only M6 lines depend on the policy; others are recorded once under "any"
        if (!/M6/.test(line) && policyName !== 'ignore') {
          continue;
        }
        const entry = { line: visible(line), policy: /M6/.test(line) ? policyName : 'any' };
        entry.feeder = await apply('feeder', line, policy);
        entry.sender = await apply('sender', line, policy);
        table.push(entry);
      }
    }
    expectGolden('filter-equivalence', table);
  });

  it('both filters leave the shared message slot / expression context in the same state', async () => {
    const results = [];
    for (const which of ['feeder', 'sender']) {
      await ready();
      const filter = which === 'feeder' ? h.controller.feeder.dataFilter : h.controller.sender.dataFilter;
      const ctx = {};
      filter('%_a=posx', ctx);
      filter('G0 X[_a + 5]', ctx);
      results.push(filter('G0 X[_a + 5]', ctx));
      destroyHarness(h);
    }
    expect(results[0]).toBe('G0 X15');
    expect(results[1]).toBe(results[0]);
  });
});
