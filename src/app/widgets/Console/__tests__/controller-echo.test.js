/* eslint-env jest */
import { EventEmitter } from 'events';
import socketIO from 'socket.io';
import CNCEngine from '../../../../server/services/cncengine/CNCEngine';
import store from '../../../../server/store';
import Grbl from '../../../../server/controllers/Grbl/GrblController';
import Marlin from '../../../../server/controllers/Marlin/MarlinController';
import Smoothie from '../../../../server/controllers/Smoothie/SmoothieController';
import TinyG from '../../../../server/controllers/TinyG/TinyGController';
import { createController } from '../../../../server/controllers/__tests__/helpers/createController';
import ConsoleWidget from '../index';

jest.mock('socket.io', () => jest.fn());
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

const marked = { echo: false };
const jog = 'G0 X1';
let machine;
let portWrite;
let engine;

beforeEach(() => {
  jest.useFakeTimers();
  portWrite = jest.fn();
  const io = Object.assign(new EventEmitter(), { use: jest.fn(), close: jest.fn() });
  socketIO.mockReturnValue(io);
  engine = new CNCEngine();
  engine.start({});
});

afterEach(() => {
  store.unset('controllers["/dev/null"]');
  engine.stop();
  machine.destroy();
  jest.useRealTimers();
});

function setup(type) {
  ({ controller: machine } = createController(type, {}, portWrite));
  store.set('controllers["/dev/null"]', machine);
  const receive = line => machine.runner.parse(line);
  if (type === Grbl) {
    receive('Grbl 1.1h [\'$\' for help]');
    receive('ok'); // settings requested during initialization
  } else if (type === Marlin) {
    receive('start');
    receive('FIRMWARE_NAME:Marlin 2.1 PROTOCOL_VERSION:1.0 MACHINE_TYPE:Test EXTRUDER_COUNT:1');
    receive('ok');
  }
  portWrite.mockClear();
  return receive;
}

function connect(id) {
  const widget = new ConsoleWidget({ widgetId: id });
  const terminal = { writeln: jest.fn(), prompt: '> ' };
  const reads = jest.fn();
  const writes = jest.fn();
  widget.terminal = terminal;
  const socket = Object.assign(new EventEmitter(), { id, handshake: {} });
  for (const [event, capture] of [['serialport:read', reads], ['serialport:write', writes]]) {
    socket.on(event, (...args) => {
      capture(...args);
      widget.controllerEvents[event](...args);
    });
  }
  engine.io.emit('connection', socket);
  machine.addConnection(socket);
  return { reads, writes, terminal, send: context => socket.emit('command', '/dev/null', 'gcode', jog, context) };
}

test('Console honors read metadata regardless of the text', () => {
  setup(Grbl);
  const client = connect('observer');
  const data = 'opaque device reply';
  machine.emit('serialport:read', data, marked);
  expect(client.terminal.writeln).not.toHaveBeenCalled();
  machine.emit('serialport:read', data);
  expect(client.terminal.writeln.mock.calls).toEqual([[data]]);
  expect(client.reads.mock.calls).toEqual([[data, marked], [data]]);
});

test('Grbl broadcasts per-dispatch ack metadata to both Consoles, including a late subscriber', () => {
  const receive = setup(Grbl);
  const a = connect('a');
  const b = connect('b');
  a.send({ ...marked });
  b.send();
  a.send();
  const late = connect('late');
  receive('ok');
  receive('ok');
  receive('ok');
  expect(portWrite.mock.calls.map(([data]) => data)).toEqual(Array(3).fill(jog + '\n'));
  for (const client of [a, b, late]) {
    expect(client.reads.mock.calls).toEqual([['ok', marked], ['ok'], ['ok']]);
    expect(client.terminal.writeln.mock.calls.filter(([line]) => line === 'ok')).toHaveLength(2);
  }
  expect(late.writes).not.toHaveBeenCalled();
  expect(a.writes.mock.calls.map(([, context]) => context.echo)).toEqual([false, undefined, undefined]);
  expect(b.writes.mock.calls).toEqual(a.writes.mock.calls);
});

test('Grbl accounts for query and direct writes, and keeps command errors and an unsolicited alarm visible', () => {
  const receive = setup(Grbl);
  const client = connect('observer');
  machine.writeln('$G');
  machine.command('gcode', jog, { ...marked });
  machine.writeln(jog);
  receive('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
  receive('ok');
  receive('error:20');
  receive('ok');
  machine.writeln(jog, { ...marked });
  receive('ok');
  receive('ALARM:1');
  const [state, queryAck, error, ack, nextAck, alarm] = client.reads.mock.calls;
  expect(state).toEqual([expect.stringMatching(/^\[GC:/)]);
  expect(queryAck).toEqual(['ok']);
  expect(error).toEqual([expect.stringMatching(/^error:20/)]);
  expect(ack).toEqual(['ok']);
  expect(nextAck).toEqual(['ok', marked]);
  expect(alarm).toEqual([expect.stringMatching(/^ALARM:1/)]);
  expect(client.terminal.writeln).toHaveBeenCalledWith(error[0]);
  expect(client.terminal.writeln).toHaveBeenCalledWith(alarm[0]);
});

test('Marlin associates numbered acknowledgments and leaves anonymous or diagnostic output visible', () => {
  const receive = setup(Marlin);
  const a = connect('a');
  machine.writeln('N1 G0 X1*97', { ...marked });
  receive('ok N1 P15 B3');
  machine.writeln('N2 G0 X1*98', { ...marked });
  receive('ok N2 P15 B3 diagnostic');
  machine.writeln('N3 G0 X1*99');
  receive('ok N3 P15 B3');
  machine.writeln(jog, { ...marked });
  receive('ok');
  expect(a.reads.mock.calls).toEqual([
    ['ok N1 P15 B3', marked], ['ok N2 P15 B3 diagnostic'], ['ok N3 P15 B3'], ['ok'],
  ]);
  expect(a.terminal.writeln).not.toHaveBeenCalledWith('ok N1 P15 B3');
  expect(a.terminal.writeln).toHaveBeenCalledWith('ok N2 P15 B3 diagnostic');
  expect(a.terminal.writeln).toHaveBeenCalledWith('ok');
});

test('Marlin leaves overlapping and reused line numbers unmarked', () => {
  const receive = setup(Marlin);
  const a = connect('a');
  machine.writeln('N1 G0 X1*97');
  machine.writeln('N2 G0 X1*98', { ...marked });
  receive('ok N1 P15 B3');
  receive('ok N2 P15 B3');
  machine.writeln('N2 G0 X1*98', { ...marked });
  receive('ok N2 P15 B3');
  expect(a.reads.mock.calls).toEqual([['ok N1 P15 B3'], ['ok N2 P15 B3'], ['ok N2 P15 B3']]);
});

test.each([
  [Smoothie, 'ok', 'ALARM: Hard limit'],
  [TinyG, '{"r":{},"f":[1,0,6]}', '{"qr":31}'],
])('%p preserves the uncorrelated raw response and reports while carrying write metadata', (type, ack, report) => {
  const receive = setup(type);
  const a = connect('a');
  machine.command('gcode', jog, { ...marked });
  receive(report);
  receive(ack);
  expect(a.writes.mock.calls).toEqual([[jog + '\n', expect.objectContaining(marked)]]);
  expect(a.reads.mock.calls).toEqual([[report], [ack]]);
  expect(a.terminal.writeln.mock.calls).toEqual([[report], [ack]]);
});

test('only boolean false opts out, including when a macro assigns an echo variable', () => {
  const receive = setup(Grbl);
  const a = connect('a');
  for (const echo of [undefined, true, 0, 'false']) {
    machine.command('gcode', ['%echo=false', jog], { echo });
    receive('ok');
  }
  expect(a.reads.mock.calls).toEqual(Array(4).fill(['ok']));
  expect(a.terminal.writeln).toHaveBeenCalledTimes(8);
});

test('Grbl leaves acks unmarked after an interleaved raw fragment', () => {
  const receive = setup(Grbl);
  const a = connect('a');
  machine.command('gcode', jog, { ...marked });
  machine.write('G0');
  receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok']]);
});

test('a failed transport write loses ownership before the next acknowledgment', () => {
  const receive = setup(Grbl);
  const a = connect('a');
  portWrite.mockImplementationOnce((data, callback) => callback(new Error('partial write')));
  machine.command('gcode', jog, { ...marked });
  receive('ok');
  expect(a.reads.mock.calls).toEqual([['ok']]);
});
