/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
// Characterization tests (plan 2.6.0): raw Grbl line -> GrblRunner -> controller wiring.
// For each device line we pin the events fanned out to a client, the bytes the controller
// writes in reaction, and the runner state seen by the next tick.
import {
  createHarness,
  destroyHarness,
  expectGolden,
  startClock,
  stopClock,
  toGoldenEvents,
  visible,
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

// Feed `lines` to an idle, ready controller. Returns what was emitted immediately
// (`immediate`) and on the next tick (`tick`, state/settings only).
const run = async (lines, prepare) => {
  h = await createHarness({ ready: true });
  h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
  await h.tick(1);
  if (prepare) {
    prepare(h);
  }
  h.socket.clear();
  h.takeWire();
  h.receive(...lines);
  const immediate = toGoldenEvents(h.socket.events.splice(0));
  const wire = h.takeWire().map(visible);
  await h.tick(1);
  const tick = toGoldenEvents(h.socket.only('controller:settings', 'Grbl:settings', 'controller:state', 'Grbl:state'));
  const reads = (events) => events.filter(e => e.name === 'serialport:read').map(e => e.args[0]);
  return { immediate, reads: reads(immediate), wire, tick, h };
};

describe('device lines -> serialport:read echo', () => {
  const cases = [
    ['ok (idle, nothing queued)', ['ok'], ['ok']],
    ['error with known code (v1.1)', ['error:9'], ['error:9 (G-code lock)']],
    ['error with unknown code', ['error:99'], ['error:99']],
    ['error text only (v0.9)', ['error: Bad number format'], ['error: Bad number format']],
    ['alarm with known code (v1.1)', ['ALARM:1'], ['ALARM:1 (Hard limit)']],
    ['alarm with unknown code', ['ALARM:99'], ['ALARM:99']],
    ['feedback message', ['[MSG:Caution: Unlocked]'], ['[MSG:Caution: Unlocked]']],
    ['feedback without MSG prefix (v0.9)', ['[Reset to continue]'], ['[Reset to continue]']],
    ['known setting (v1.1)', ['$110=500.000'], ['$110=500.000 (X-axis maximum rate, mm/min)']],
    ['version line', ['[VER:1.1h.20190825:]'], ['[VER:1.1h.20190825:]']],
    ['options line', ['[OPT:V,15,128]'], ['[OPT:V,15,128]']],
    ['echo line', ['[echo: G1X0]'], ['[echo: G1X0]']],
    ['unparsed line', ['hello world'], ['hello world']],
    ['startup banner', ['Grbl 1.1h [\'$\' for help]'], ['Grbl 1.1h [\'$\' for help]']],
    ['parameters (offsets)', ['[G54:0.000,0.000,0.000]'], ['[G54:0.000,0.000,0.000]']],
    ['tool length offset', ['[TLO:0.000]'], ['[TLO:0.000]']],
  ];

  it.each(cases)('%s', async (_name, lines, expected) => {
    const r = await run(lines);
    expect(r.reads).toEqual(expected);
  });

  it('a status report is not echoed unless the client asked for it with `?`', async () => {
    const r = await run(['<Idle|MPos:1.000,0.000,0.000|FS:0,0>']);
    expect(r.reads).toEqual([]);
  });

  it('a status report is echoed once after a client-issued `?`', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.controller.command('statusreport');
    h.receive('<Idle|MPos:1.000,0.000,0.000|FS:0,0>', '<Idle|MPos:1.000,0.000,0.000|FS:0,0>');
    const reads = h.socket.only('serialport:read').map(e => e[1]);
    expect(reads).toEqual(['<Idle|MPos:1.000,0.000,0.000|FS:0,0>']);
  });

  it('a parser state is echoed (with its `ok`) only after a client-issued `$G`', async () => {
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.controller.write('$G\n');
    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok');
    expect(h.socket.only('serialport:read').map(e => e[1])).toEqual([
      '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]',
      'ok',
    ]);
  });

  it('the polled `$G` reply is swallowed: no echo, and its `ok` does not advance the feeder', async () => {
    h = await createHarness({ ready: true });
    await h.tick(1); // `$G` is now outstanding
    h.socket.clear();
    h.controller.feeder.feed(['G0 X1', 'G0 X2']);
    h.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok');
    expect(h.socket.only('serialport:read')).toEqual([]);
    expect(h.controller.feeder.size()).toBe(2);
  });
});

describe('state changes seen on the next tick', () => {
  it('ALARM sets activeState to Alarm', async () => {
    const r = await run(['ALARM:1']);
    expect(r.tick.find(e => e.name === 'controller:state').args[1].status.activeState).toBe('Alarm');
  });

  it('startup banner updates settings.version', async () => {
    const r = await run(['Grbl 1.1f [\'$\' for help]']);
    const settings = r.tick.find(e => e.name === 'controller:settings');
    expect(settings.args[1].version).toBe('1.1f');
  });

  it('`$` settings accumulate by name', async () => {
    const r = await run(['$0=10', '$1=25', '$0=12']);
    expect(r.tick.find(e => e.name === 'controller:settings').args[1].settings).toEqual({ $0: '12', $1: '25' });
  });

  it('parameters accumulate by name', async () => {
    const r = await run(['[G54:1.000,2.000,3.000]', '[TLO:0.500]']);
    expect(r.tick.find(e => e.name === 'controller:settings').args[1].parameters).toEqual({
      G54: { x: '1.000', y: '2.000', z: '3.000' },
      TLO: '0.500',
    });
  });

  it('[GC:] updates the modal state', async () => {
    const r = await run(['[GC:G1 G55 G18 G20 G91 G93 M3 M8 T2 F100 S500]']);
    const { parserstate } = r.tick.find(e => e.name === 'controller:state').args[1];
    expect(parserstate).toMatchObject({
      modal: { motion: 'G1', wcs: 'G55', plane: 'G18', units: 'G20', distance: 'G91', feedrate: 'G93', spindle: 'M3', coolant: 'M8' },
      tool: '2',
    });
  });

  it('pin state is cleared when the field disappears from a report', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0|Pn:XZ>');
    expect(h.controller.runner.state.status.pinState).toBe('XZ');
    h.receive('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    expect(h.controller.runner.state.status.pinState).toBe('');
  });
});

describe('write filter keeps $13 in sync with what the client wrote', () => {
  it('writing `$13=1` flips settings.$13 immediately (before the device confirms)', async () => {
    h = await createHarness({ ready: true });
    h.takeWire();
    h.controller.command('gcode', '$13=1');
    expect(h.takeWire()).toEqual(['$13=1\n']);
    expect(h.controller.runner.settings.settings.$13).toBe('1');
    await h.tick(1);
    expect(h.socket.only('controller:settings').pop()[2].settings.$13).toBe('1');
  });

  it('other settings are not touched by the filter', async () => {
    h = await createHarness({ ready: true });
    h.controller.command('gcode', '$110=500');
    expect(h.controller.runner.settings.settings.$110).toBeUndefined();
  });
});

describe('probe results ([PRB:])', () => {
  it('is echoed and, with no autolevel running, produces no autolevel events', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|MPos:0.000,0.000,5.000|FS:0,0|WCO:0.000,0.000,0.000>');
    h.socket.clear();
    h.receive('[PRB:0.000,0.000,-1.500:1]');
    expect(h.socket.names()).toEqual(['serialport:read']);
  });

  it('records each successful probe against the next grid node while autolevel runs', async () => {
    h = await createHarness({ ready: true });
    h.receive('<Idle|MPos:0.000,0.000,5.000|FS:0,0|WCO:0.000,0.000,0.000>', '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
    h.controller.probeState.probePoints = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    h.socket.clear();
    h.receive('[PRB:0.100,0.100,-1.500:1]', '[PRB:10.100,0.000,-1.000:1]');
    expect(h.socket.only('autolevel:update', 'autolevel:complete')).toEqual([
      ['autolevel:update', { current: 1, total: 2, probedPos: { x: 0, y: 0, z: -1.5 }, minZ: -1.5, maxZ: -1.5, maxDeviation: 0 }],
      ['autolevel:update', { current: 2, total: 2, probedPos: { x: 10, y: 0, z: -1 }, minZ: -1.5, maxZ: -1, maxDeviation: 0.5 }],
      ['autolevel:complete'],
    ]);
  });
});

describe('golden: raw line table', () => {
  it('events, writes and state changes per device line', async () => {
    const lines = [
      '<Idle|MPos:10.000,20.000,30.000|FS:0,0|WCO:1.000,2.000,3.000>',
      '<Idle|MPos:11.000,20.000,30.000|FS:0,0>',
      '<Run|MPos:12.000,20.000,30.000|Bf:14,120|FS:500,0|Ov:100,100,100>',
      '<Hold:0|MPos:12.000,20.000,30.000|FS:0,0|Pn:P>',
      'ok',
      'error:20',
      'ALARM:2',
      '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]',
      '$100=250.000',
      '[MSG:Pgm End]',
      'Grbl 1.1h [\'$\' for help]',
    ];
    const out = [];
    h = await createHarness({ ready: true });
    h.socket.clear();
    h.takeWire();
    for (const line of lines) {
      h.receive(line);
      const events = toGoldenEvents(h.socket.events.splice(0));
      await h.tick(1);
      const afterTick = toGoldenEvents(h.socket.events.splice(0))
        .filter(e => !['feeder:status', 'sender:status'].includes(e.name))
        .map(e => (e.name === 'controller:state' ? { name: e.name, status: e.args[1].status, parserstate: e.args[1].parserstate } : e))
        .filter(e => e.name !== 'Grbl:state');
      out.push({ line, immediate: events, wire: h.takeWire().map(visible), afterTick });
    }
    expectGolden('runner-line-table', out);
  });
});
