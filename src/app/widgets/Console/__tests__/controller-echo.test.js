/* eslint-env jest */
import { EventEmitter } from 'events';
import socketIO from 'socket.io';
import Controller from 'app/lib/controller/Controller';
import GrblSimulator from '../../../../../grbl-simulator/grbl-simulator';
import CNCEngine from '../../../../server/services/cncengine/CNCEngine';
import config from '../../../../server/services/configstore';
import store from '../../../../server/store';
import ConsoleWidget from '../index';

jest.mock('socket.io', () => jest.fn());
jest.mock('serialport', () => {
  const { EventEmitter: Emitter } = require('events');
  class SerialPort extends Emitter {
    writes = [];

    pipe(parser) {
      this.parser = parser;
      return parser;
    }

    open(callback) {
      this.isOpen = true;
      callback();
    }

    close(callback) {
      this.isOpen = false;
      callback();
    }

    write(bytes) {
      this.writes.push(Buffer.from(bytes).toString());
    }
  }
  return { SerialPort };
});

jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('app/config/settings', () => ({}));
jest.mock('app/lib/controller', () => ({}));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/portal', () => jest.fn());
jest.mock('../Console', () => 'Console');
jest.mock('../Settings', () => 'Settings');
jest.mock('../index.styl', () => ({}));
jest.mock('../../WidgetConfig', () => jest.fn(() => ({ get: (key, fallback) => fallback })));

const path = '/fake/echo';
const hidden = { echo: false };
const jog = 'G0 X1';
const envelope = (body, length, status = 0) => JSON.stringify({ r: body, f: [1, status, length] });
const ok = type => (type === 'TinyG' ? envelope({}, jog.length + 1) : 'ok');
let engine;
let io;
let socketId;

beforeEach(() => {
  jest.useFakeTimers();
  io = new EventEmitter();
  io.use = jest.fn();
  io.close = jest.fn();
  socketIO.mockReturnValue(io);
  jest.spyOn(config, 'get').mockImplementation((key, fallback) => {
    if (key === 'macros') {
      return [{ id: 'fixture', content: 'G4 P0' }];
    }
    return fallback;
  });
  engine = new CNCEngine();
  engine.start({});
  socketId = 0;
});

afterEach(() => {
  const controller = store.get(`controllers["${path}"]`);
  if (controller) {
    controller.destroy();
    store.unset(`controllers["${path}"]`);
  }
  engine.stop();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Separate incoming and outgoing emitters like a pair of Socket.IO sockets.
// Both the CNCEngine command handlers and the browser Controller actually run.
const connect = (type) => {
  const incoming = new EventEmitter();
  const outgoing = new EventEmitter();
  const client = new Controller({
    connect: () => ({ on: incoming.on.bind(incoming), emit: outgoing.emit.bind(outgoing) }),
  });
  client.connect();

  const widget = new ConsoleWidget({ widgetId: 'console' });
  widget.setState = jest.fn();
  const reads = jest.fn();
  const writes = jest.fn();
  client.addListener('serialport:read', reads);
  client.addListener('serialport:write', writes);
  Object.entries(widget.controllerEvents).forEach(([event, listener]) => client.addListener(event, listener));
  io.emit('connection', {
    id: String(++socketId),
    handshake: {},
    on: outgoing.on.bind(outgoing),
    emit: incoming.emit.bind(incoming),
    join: jest.fn(),
    leave: jest.fn(),
  });
  outgoing.emit('open', path, { controllerType: type, baudrate: 115200 });
  const terminal = { writeln: jest.fn(), clear: jest.fn(), prompt: '> ' };
  widget.terminal = terminal;
  return { client, reads, writes, terminal, widget, close: () => outgoing.emit('close', path) };
};

const setup = async (type, boot = true) => {
  const first = connect(type);
  const controller = store.get(`controllers["${path}"]`);
  const { port } = controller.connection;
  const receive = raw => port.parser.write(Buffer.from(raw + '\r\n'));
  if (boot) {
    if (type === 'Grbl') {
      receive('Grbl 1.1h [\'$\' for help]');
      expect(port.writes).toContain('$$\n');
      receive('ok');
    } else if (type === 'Marlin') {
      receive('start');
      expect(port.writes).toEqual(['M115\n', 'M115\n']);
      receive('FIRMWARE_NAME:Marlin 2.1 PROTOCOL_VERSION:1.0 MACHINE_TYPE:Test EXTRUDER_COUNT:1');
      receive('ok');
      first.client.writeln('M105');
      receive('ok T:21.0 /0.0');
    } else if (type === 'Smoothie') {
      expect(port.writes).toContain('version\n');
      receive('Smoothie');
      receive('ok');
      receive('Build version: edge, Build date: 2020, MCU: LPC1769, System Clock: 120MHz');
    } else {
      receive(envelope({ fv: 0.99, fb: 100.19, msg: 'Loading configs from EEPROM' }, 0, 15));
      receive(envelope({ fv: 0.99, fb: 100.19, msg: 'SYSTEM READY' }, 0));
      await jest.advanceTimersByTimeAsync(900);
      expect(port.writes).toContain('{sys:n}\n');
      receive(envelope({ sys: { ej: 1, jv: 4 } }, 9));
      receive(envelope({ mt: 2 }, 7));
      receive(envelope({ pwr: {} }, 8));
      receive(envelope({ qr: 32 }, 7));
      receive(envelope({ sr: { stat: 1 } }, 7));
    }
  }
  first.reads.mockClear();
  first.writes.mockClear();
  first.terminal.writeln.mockClear();
  port.writes.length = 0;
  return { ...first, controller, port, receive };
};

describe.each(['Grbl', 'Marlin', 'Smoothie', 'TinyG'])('%s echo', type => {
  test.each([
    ['MPG first', false, false], ['MPG first', false, true],
    ['MPG first', true, false], ['MPG first', true, true],
    ['Axes first', false, false], ['Axes first', false, true],
    ['Axes first', true, false], ['Axes first', true, true],
  ])('%s, MPG marked %s, Axes marked %s', async (order, mpgMarked, axesMarked) => {
    const mpg = await setup(type);
    const axes = connect(type);
    const commands = [[mpg, mpgMarked], [axes, axesMarked]];
    if (order === 'Axes first') {
      commands.reverse();
    }
    // Axes sends three separate gcode commands in its jog action.
    const sequence = ['G91', jog, 'G90'];
    const expectedReads = [];
    commands.forEach(([sender, marked]) => sequence.forEach(line => {
      sender.client.command('gcode', line, marked ? { ...hidden } : undefined);
    }));
    expect(mpg.port.writes).toHaveLength(type === 'Marlin' ? 1 : 6);
    commands.forEach(([, marked]) => sequence.forEach(line => {
      const reply = type === 'TinyG' ? envelope({}, line.length + 1) : 'ok';
      mpg.receive(reply);
      expectedReads.push(marked ? [reply, hidden] : [reply]);
    }));
    const bytes = sequence.concat(sequence).map(line => line + '\n');
    expect(mpg.port.writes).toEqual(bytes);
    [mpg, axes].forEach(observer => {
      expect(observer.reads.mock.calls).toEqual(expectedReads);
      expect(observer.writes.mock.calls.map(([data]) => data)).toEqual(bytes);
      expect(observer.terminal.writeln).toHaveBeenCalledTimes(6 * commands.filter(([, marked]) => !marked).length);
    });
  });

  test('late Console receives identical reply metadata, including direct writes bypassing the feeder', async () => {
    const a = await setup(type);
    a.client.command('gcode', jog, { ...hidden });
    a.client.writeln(jog);
    const late = connect(type);
    a.receive(ok(type));
    a.receive(ok(type));
    expect(late.writes).not.toHaveBeenCalled();
    expect(late.reads.mock.calls).toEqual([[ok(type), hidden], [ok(type)]]);
    expect(a.reads.mock.calls).toEqual(late.reads.mock.calls);
    expect(late.terminal.writeln.mock.calls).toEqual([[ok(type)]]);
  });

  test('filtered feeder input, fragmented/multiline writes and mixed display flags', async () => {
    const a = await setup(type);
    a.client.command('gcode', '%_x=1', { ...hidden });
    a.client.write('G0', hidden);
    a.client.write(' X1\nG0', hidden);
    a.client.write(' X1\nG0 X1\n');
    expect(a.port.writes).toEqual(['G0', ' X1\nG0', ' X1\nG0 X1\n']);
    a.receive(ok(type));
    a.receive(ok(type));
    a.receive(ok(type));
    expect(a.reads.mock.calls).toEqual([[ok(type), hidden], [ok(type)], [ok(type)]]);
  });

  test('serial error and close/reopen with stale successes leave later replies visible', async () => {
    const a = await setup(type);
    a.client.writeln(jog, hidden);
    a.port.emit('error', new Error('read failed'));
    a.client.writeln(jog, hidden);
    a.receive(ok(type));
    expect(a.reads.mock.calls).toEqual([[ok(type)]]);
    a.close();
    const b = await setup(type, false);
    b.client.writeln(jog, hidden);
    b.receive(ok(type));
    b.receive(ok(type));
    expect(b.reads.mock.calls).toEqual([[ok(type)], [ok(type)]]);
  });

  test('transport write exception cannot leave a hidden owner behind', async () => {
    const a = await setup(type);
    a.client.writeln(jog, hidden);
    jest.spyOn(a.port, 'write').mockImplementationOnce(() => {
 throw Error('write failed');
});
    expect(() => a.client.writeln(jog)).toThrow('write failed');
    a.receive(ok(type));
    expect(a.reads.mock.calls).toEqual([[ok(type)]]);
  });
});

test.each(['Grbl', 'Smoothie'])('%s accounts for visible and periodic $G, realtime status and diagnostics', async type => {
  const a = await setup(type);
  const parserState = '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]';
  const status = type === 'Grbl' ? '<Idle|MPos:0.000,0.000,0.000|FS:0,0>' : '<Idle,MPos:0,0,0,WPos:0,0,0>';
  a.client.writeln('$G');
  a.client.writeln(jog, hidden);
  a.client.write('?');
  a.receive(status);
  a.receive(parserState);
  a.receive('ok');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([[status], [parserState], ['ok'], ['ok', hidden]]);

  a.reads.mockClear();
  await jest.advanceTimersByTimeAsync(250);
  expect(a.port.writes.slice(-2)).toEqual(['?', '$G\n']);
  a.client.writeln(jog, hidden);
  a.receive(status);
  if (type === 'Smoothie') {
    a.receive('ALARM: Hard limit');
  }
  a.receive(parserState);
  a.receive('ok');
  a.receive('ok');
  const expected = type === 'Smoothie' ? [['ALARM: Hard limit']] : [];
  expect(a.reads.mock.calls).toEqual([...expected, ['ok', hidden]]);
});

test.each(['Grbl', 'Smoothie', 'TinyG', 'Marlin'])('%s keeps a rejection visible and the next visible command intact', async type => {
  const a = await setup(type);
  a.client.writeln(jog, hidden);
  a.client.writeln(jog);
  const error = { Grbl: 'error:20', Smoothie: 'error:Alarm lock', Marlin: 'Error:Printer halted. kill() called!', TinyG: envelope({}, 6, 20) }[type];
  a.receive(error);
  a.receive(ok(type));
  expect(a.reads.mock.calls.every(args => args.length === 1)).toBe(true);
  expect(a.reads.mock.calls[0][0]).toContain(type === 'Grbl' ? 'error:20' : error);
  if (type === 'TinyG') {
    expect(a.reads.mock.calls[1][0]).toMatch(/^error:20/);
  }
  a.client.writeln(jog, hidden);
  a.receive(ok(type));
  expect(a.reads.mock.calls.at(-1)).toEqual(type === 'Marlin' ? ['ok'] : [ok(type), hidden]);
});

test.each(['Grbl', 'Marlin', 'Smoothie', 'TinyG'])('%s reset with an intervening dispatch cannot relabel a stale reply', async type => {
  const a = await setup(type);
  a.client.writeln(jog, hidden);
  a.client.command('reset');
  a.client.writeln(jog, hidden);
  if (type === 'Grbl') {
    a.receive('Grbl 1.1h [\'$\' for help]');
  } else if (type === 'Marlin') {
    a.receive('FIRMWARE_NAME:Marlin 2.1 PROTOCOL_VERSION:1.0 MACHINE_TYPE:Test EXTRUDER_COUNT:1');
  } else if (type === 'TinyG') {
    a.receive(envelope({ fv: 0.99, fb: 100.19, msg: 'SYSTEM READY' }, 0));
  }
  a.receive(ok(type));
  expect(a.reads.mock.calls.at(-1)).toEqual([ok(type)]);
});

test('Grbl counts both CR and LF, ignores realtime bytes inside a fragment, and re-arms after a clean reset', async () => {
  const a = await setup('Grbl');
  a.client.write('G0', hidden);
  a.client.write('?~!\x85');
  a.client.write(' X1\r\n', hidden);
  a.client.command('feeder:stop');
  a.client.writeln(jog);
  ['ok', 'ok', 'ok'].forEach(a.receive);
  expect(a.reads.mock.calls).toEqual([['ok', hidden], ['ok', hidden], ['ok']]);
  a.client.command('reset');
  a.receive('Grbl 1.1h [\'$\' for help]');
  a.client.writeln(jog, hidden);
  a.receive('ok');
  expect(a.reads.mock.calls.at(-1)).toEqual(['ok', hidden]);
});

test('Marlin counts combined temperature once, keeps advanced ok and position data, and preserves query routing', async () => {
  const a = await setup('Marlin');
  a.controller.query.type = 'temperature';
  a.controller.query.issue();
  a.client.writeln(jog, hidden);
  const temperature = ' T:20.00 /0.00';
  const combined = 'ok T:21.00 /0.00';
  a.receive(temperature);
  a.receive(combined);
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([[temperature], [combined], ['ok', hidden]]);
  expect(a.controller.runner.state.extruder.deg).toBe('21.00');
  a.controller.query.type = 'position';
  a.controller.query.issue();
  a.receive('X:1.00 Y:2.00 Z:3.00 E:0.00 Count X:1 Y:2 Z:3');
  a.receive('ok');
  expect(a.reads).toHaveBeenCalledTimes(3);
  a.client.writeln('N1 G0 X1*97', hidden);
  a.client.writeln(jog, hidden);
  a.receive('ok N1 P15 B3');
  a.receive('ok');
  expect(a.reads.mock.calls.slice(-2)).toEqual([['ok N1 P15 B3'], ['ok', hidden]]);
  a.client.writeln(jog, hidden);
  a.receive('Resend: 2');
  a.receive('ok');
  expect(a.reads.mock.calls.slice(-2)).toEqual([['Resend: 2'], ['ok']]);
});

test.each(['play /sd/test.gcode', 'G91 G0 X1', '$J X0.01'])('Smoothie keeps replies visible when cardinality is uncertain for %s', async command => {
  const a = await setup('Smoothie');
  a.client.write('G0 X1\r', hidden);
  a.client.write('\n');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok', hidden]]);
  a.client.writeln(command);
  a.client.writeln(jog, hidden);
  a.receive('ok');
  expect(a.reads.mock.calls.at(-1)).toEqual(['ok']);
});

test('TinyG distinguishes unsolicited, wrapped, and nonzero frames before the runner advances', async () => {
  const a = await setup('TinyG');
  a.client.writeln('{"qr":""}', hidden);
  a.client.writeln(jog, hidden);
  const qr = '{"qr":32}';
  const sr = '{"sr":{"stat":3}}';
  const prb = '{"prb":{"e":1,"z":-1.5}}';
  const reply = envelope({ qr: 31 }, 10);
  [qr, sr, prb, reply, ok('TinyG')].forEach(a.receive);
  expect(a.reads.mock.calls).toEqual([[qr], [sr], [prb], [reply], [ok('TinyG'), hidden]]);
  expect(a.controller.runner.state.sr.machineState).toBe(3);

  a.client.writeln(jog, hidden);
  a.client.writeln(jog, hidden);
  const failure = envelope({}, 6, 20);
  [failure, ok('TinyG')].forEach(a.receive);
  expect(a.reads.mock.calls.slice(-3)).toEqual([[failure], [expect.stringMatching(/^error:20/)], [ok('TinyG'), hidden]]);
});

test.each(['{"r":{"msg":"fault"},"r":{},"f":[1,0,6]}', '{"r":{},"f":[1,"0",6]}', '{"r":{},"f":[2,0,6]}', '{"r":{},"f":[1,0,6,999999]}', '{"r":{', '{"f":[1,0,6]}', 'tinyg [mm] ok>'])(
  'TinyG leaves an ambiguous frame and its following replies visible: %s', async frame => {
    const a = await setup('TinyG');
    a.client.writeln(jog, hidden);
    a.receive(frame);
    a.client.writeln(jog, hidden);
    a.receive(ok('TinyG'));
    expect(a.reads.mock.calls[0]).toEqual([frame]);
    expect(a.reads.mock.calls.at(-1)).toEqual([ok('TinyG')]);
  }
);

test.each(['{jv:0}', '$ej=0', '%', '{"qr":""}'])('TinyG mode changes, flush and overtaking queries abandon attribution: %s', async command => {
  const a = await setup('TinyG');
  a.client.writeln(jog, hidden);
  a.client.write(command + (command === '%' ? '' : '\n'));
  a.receive(ok('TinyG'));
  expect(a.reads.mock.calls).toEqual([[ok('TinyG')]]);
});

test('TinyG AVR validates the checksum in peer and nested footers', async () => {
  const a = await setup('TinyG');
  for (const raw of [
    '{"r":{},"f":[1,0,6,4399]}',
    '{"r":{"f":[1,0,6,3331]}}',
  ]) {
    a.client.writeln(jog, hidden);
    a.receive(raw);
    expect(a.reads.mock.calls.at(-1)).toEqual([raw, hidden]);
  }
});

test('two Consoles render only visible reads and writes in a 20 Hz jog stream mixed with MDI, macro and probe traffic', async () => {
  const a = await setup('Grbl');
  const b = connect('Grbl');
  let readFrom = 0;
  const probe = '[PRB:0.000,0.000,-1.250:1]';
  const visible = [];
  for (let tick = 0; tick < 20; ++tick) {
    a.client.command('gcode', jog, { ...hidden });
    if (tick % 5 === 0) {
      b.client.writeln('G90'); // MDI
      b.client.command('macro:run', 'fixture');
      b.client.writeln('G38.2 Z-2 F50');
    }
    if (tick === 12) {
      a.client.command('gcode', jog);
    }
    jest.advanceTimersByTime(50);
    for (const bytes of a.port.writes.slice(readFrom)) {
      if (bytes === '?') {
        a.receive('<Idle|MPos:0,0,0|FS:0,0>');
      } else if (bytes === '$G\n') {
        a.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
        a.receive('ok');
      } else {
        if (bytes.startsWith('G38.2')) {
          a.receive(probe);
        }
        a.receive('ok');
        if (bytes !== jog + '\n') {
          visible.push(bytes);
        }
      }
    }
    readFrom = a.port.writes.length;
  }
  expect(visible).toHaveLength(12);
  expect(a.port.writes.filter(line => line === jog + '\n')).toHaveLength(21);
  for (const observer of [a, b]) {
    expect(observer.reads.mock.calls.filter(([, ctx]) => ctx?.echo === false)).toHaveLength(20);
    expect(observer.terminal.writeln.mock.calls.filter(([line]) => line === 'ok')).toHaveLength(13);
    expect(observer.terminal.writeln.mock.calls.filter(([line]) => line === probe)).toHaveLength(4);
    expect(observer.terminal.writeln.mock.calls).toHaveLength(30);
  }
});

test('Console treats only boolean false as hidden and retains same-widget write deduplication', async () => {
  const a = await setup('Grbl');
  for (const echo of [undefined, null, 0, 'false', true]) {
    a.client.writeln(jog, { echo });
    a.receive('ok');
    a.controller.emit('serialport:read', 'diagnostic', { echo });
  }
  a.client.write('?', { __sender__: a.widget.senderId });
  a.controller.emit('serialport:read', 'arbitrary text', hidden);
  expect(a.terminal.writeln).toHaveBeenCalledTimes(15);
  expect(a.reads.mock.calls.at(-1)).toEqual(['arbitrary text', hidden]);
});

test.each(['Grbl', 'Marlin', 'Smoothie', 'TinyG'])('%s accounts for silent Sender writes and retains its pacing', async type => {
  const a = await setup(type);
  a.client.command('gcode:load', 'sender.nc', 'G0 X2\nG0 X3');
  a.client.command('gcode:start');
  const buffered = type === 'Grbl' || type === 'Smoothie';
  expect(a.port.writes).toHaveLength(buffered ? 3 : 1);
  for (let index = 0; index < 3; ++index) {
    const bytes = a.port.writes[index];
    expect(bytes).toEqual(expect.any(String));
    a.receive(type === 'TinyG' ? envelope({ n: index + 1 }, bytes.length) : 'ok');
    expect(a.controller.sender.state.received).toBe(index + 1);
  }
  expect(a.reads).not.toHaveBeenCalled();
  expect(a.writes).not.toHaveBeenCalled();
  a.client.command('gcode:stop');
  if (type === 'TinyG') {
    expect(a.port.writes.at(-1)).toBe('{"qr":""}\n');
    a.receive(envelope({ qr: 32 }, 10));
  }
  a.client.writeln(jog, hidden);
  a.receive(ok(type));
  expect(a.reads.mock.calls.at(-1)).toEqual([ok(type), hidden]);
});

test('a write callback failure invalidates ownership even before a stream error is emitted', async () => {
  const a = await setup('Grbl');
  let completed;
  jest.spyOn(a.port, 'write').mockImplementationOnce((bytes, callback) => {
 completed = callback;
});
  a.client.writeln(jog, hidden);
  a.client.writeln(jog, hidden);
  completed(new Error('partial write'));
  a.receive('ok');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok'], ['ok']]);
});

test.each(['Grbl', 'Marlin', 'Smoothie', 'TinyG'])('%s leaves a line assembled by different clients visible even when both opt out', async type => {
  const a = await setup(type);
  const b = connect(type);
  a.client.write('G0', hidden);
  b.client.write(' X1\n', hidden);
  a.receive(ok(type));
  expect(a.reads.mock.calls).toEqual([[ok(type)]]);
  expect(b.reads.mock.calls).toEqual(a.reads.mock.calls);
});

test('Marlin invalid extruder diagnostic retires M105 without an extra ok', async () => {
  const a = await setup('Marlin');
  a.client.writeln('M105 T99', hidden);
  a.client.writeln(jog, hidden);
  a.receive('echo:M105 Invalid extruder 99');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['echo:M105 Invalid extruder 99'], ['ok', hidden]]);
});

test.each(['Grbl', 'Smoothie'])('%s retains in-flight Sender ownership when a workflow stops', async type => {
  const a = await setup(type);
  a.client.command('gcode:load', 'sender.nc', 'G0 X2');
  a.client.command('gcode:start');
  a.client.command('gcode:stop');
  a.client.writeln(jog, hidden);
  expect(a.port.writes).toHaveLength(3);
  ['ok', 'ok', 'ok'].forEach(a.receive);
  expect(a.reads.mock.calls).toEqual([['ok'], ['ok'], ['ok', hidden]]);
});

test('Marlin mismatched advanced line number leaves the next anonymous ok visible', async () => {
  const a = await setup('Marlin');
  a.client.writeln(jog, hidden);
  a.client.writeln(jog, hidden);
  a.receive('ok N152 P15 B3');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok N152 P15 B3'], ['ok']]);
});

test('macro variables named echo cannot change the submitted display flag', async () => {
  const a = await setup('Grbl');
  a.client.command('gcode', ['%echo=false', jog]);
  a.receive('ok');
  a.client.command('gcode', ['%echo=true', jog], { ...hidden });
  a.receive('ok');
  expect(a.writes.mock.calls.map(([, context]) => context.echo)).toEqual([undefined, false]);
  expect(a.reads.mock.calls).toEqual([['ok'], ['ok', hidden]]);
});

test('a malformed serial reply or a parser read error leaves the next success visible', async () => {
  const a = await setup('Grbl');
  a.client.writeln(jog, hidden);
  a.receive('o\ufffd');
  a.client.writeln(jog, hidden);
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['o\ufffd'], ['ok']]);
  a.close();
  const b = await setup('Grbl');
  b.client.writeln(jog, hidden);
  b.port.parser.emit('error', new Error('parser read failure'));
  b.receive('ok');
  expect(b.reads.mock.calls).toEqual([['ok']]);
});

test.each(['Marlin', 'Smoothie', 'TinyG'])('%s sustains 20 Hz marked jogs among MDI, macro, probe and poll replies', async type => {
  const a = await setup(type);
  const b = connect(type);
  let head = 0;
  const probe = type === 'TinyG' ? '{"prb":{"e":1,"z":-1.25}}' : '[PRB:0,0,-1.250:1]';
  const position = 'X:0.00 Y:0.00 Z:-1.25 E:0.00 Count X:0 Y:0 Z:-1';
  const respond = () => {
    while (head < a.port.writes.length) {
      const bytes = a.port.writes[head++];
      const line = bytes.trim();
      if (line === '?') {
        a.receive('<Idle,MPos:0,0,0,WPos:0,0,0>');
        continue;
      }
      if (line === 'M105') {
        a.receive('ok T:21.00 /0.00');
        continue;
      }
      if (line === '$G') {
        a.receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
      } else if (line === 'M114') {
        a.receive(position);
      } else if (line.startsWith('G38.2') && type !== 'Marlin') {
        a.receive(probe);
      }
      a.receive(type === 'TinyG' ? envelope({}, bytes.length) : 'ok');
    }
  };
  for (let tick = 0; tick < 20; ++tick) {
    a.client.command('gcode', jog, { ...hidden });
    if (tick % 5 === 0) {
      b.client.command('gcode', 'G90');
      b.client.command('macro:run', 'fixture');
      b.client.command('gcode', 'G38.2 Z-2 F50');
    }
    respond();
    jest.advanceTimersByTime(50);
    respond();
  }
  expect(a.port.writes.filter(line => line === jog + '\n')).toHaveLength(20);
  expect(a.port.writes.filter(line => line === 'G4 P0\n')).toHaveLength(4);
  expect(a.port.writes.filter(line => line === 'G38.2 Z-2 F50\n')).toHaveLength(4);
  for (const observer of [a, b]) {
    expect(observer.reads.mock.calls.filter(([, ctx]) => ctx?.echo === false)).toHaveLength(20);
    expect(observer.writes.mock.calls.filter(([, ctx]) => ctx?.echo === false)).toHaveLength(20);
    const measurement = type === 'Marlin' ? position : probe;
    expect(observer.terminal.writeln.mock.calls.filter(([line]) => line === measurement).length).toBeGreaterThanOrEqual(4);
  }
});

test('Grbl simulator supplies startup, settings, and the replies to two identical jogs', async () => {
  const a = await setup('Grbl', false);
  const sim = new GrblSimulator();
  try {
    const deliver = data => a.port.parser.write(Buffer.from(data));
    sim.on('data', deliver);
    jest.spyOn(a.port, 'write').mockImplementation(bytes => sim.processLineAsync(bytes.trim(), deliver));
    deliver(sim.getStartupMessage());
    expect(a.reads.mock.calls.some(([line]) => line.startsWith('$0='))).toBe(true);
    a.reads.mockClear();
    a.client.command('gcode', '$J=G91 X1 F100', { ...hidden });
    a.client.command('gcode', '$J=G91 X1 F100');
    expect(a.reads.mock.calls).toEqual([['ok', hidden], ['ok']]);
  } finally {
    sim.destroy();
  }
});

test('TinyG setup traffic on a warm port cannot establish anonymous reply ownership', async () => {
  const a = await setup('TinyG', false);
  a.receive(envelope({ fv: 0.99, fb: 100.19, msg: 'SYSTEM READY' }, 0));
  await jest.advanceTimersByTimeAsync(900);
  a.receive(envelope({ sys: { ej: 1, jv: 4 } }, 9));
  a.client.writeln(jog, hidden);
  a.receive(ok('TinyG'));
  expect(a.reads.mock.calls.at(-1)).toEqual([ok('TinyG')]);
});

test('Smoothie matches reply-bearing shell jogs across an out-of-band Ctrl-Y stop', async () => {
  const a = await setup('Smoothie');
  a.client.writeln('$J -c X1', hidden);
  a.client.write('\x19');
  a.client.writeln('$J -r X0.01');
  a.receive('ok');
  a.receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok', hidden], ['ok']]);
});
