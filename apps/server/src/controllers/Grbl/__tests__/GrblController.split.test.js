/* eslint-env jest */
import { EventEmitter } from 'events';
import ClientHub from '../ClientHub';
import GrblController from '../GrblController';
import buildContext from '../helpers/buildContext';
import { FEED_OVERRIDE_BYTES, RAPID_OVERRIDE_BYTES, SPINDLE_OVERRIDE_BYTES, lookupOverride } from '../helpers/overrides';
import { parseProbeFile, formatProbeFile } from '../helpers/probeFile';
import { isRealtimeCommand } from '../helpers/realtime';
import { buildToolChangeProgram } from '../commands/toolChange';

jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));

describe('ClientHub', () => {
  it('runs onEmit observers for every event, also without sockets, before delivery', () => {
    const hub = new ClientHub();
    const order = [];
    hub.onEmit((name, ...args) => order.push(['observer', name, ...args]));
    hub.broadcast('a', 1);
    const socket = { id: 's1', emit: (name, ...args) => order.push(['socket', name, ...args]) };
    hub.add(socket);
    hub.broadcast('b', 2, 3);
    expect(order).toEqual([['observer', 'a', 1], ['observer', 'b', 2, 3], ['socket', 'b', 2, 3]]);
    expect(hub.ids()).toEqual(['s1']);
    hub.remove(socket);
    expect(hub.ids()).toEqual([]);
  });

  it('unsubscribes observers', () => {
    const hub = new ClientHub();
    const seen = [];
    const off = hub.onEmit((name) => seen.push(name));
    hub.broadcast('a');
    off();
    hub.broadcast('b');
    expect(seen).toEqual(['a']);
  });
});

describe('GrblController connection injection', () => {
  it('builds its transport through deps.createConnection', () => {
    const fake = Object.assign(new EventEmitter(), { isOpen: false, write: jest.fn() });
    const createConnection = jest.fn(() => fake);
    const controller = new GrblController({ io: null }, { port: '/dev/x', baudrate: 9600, rtscts: true }, { createConnection });
    clearInterval(controller.queryTimer);
    expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({ path: '/dev/x', baudRate: 9600, rtscts: true, writeFilter: expect.any(Function) }));
    expect(controller.connection).toBe(fake);
  });

  it('routes controller events through the hub (2.4 choke point)', () => {
    const controller = new GrblController({ io: null }, { port: '/dev/x' }, { createConnection: () => new EventEmitter() });
    clearInterval(controller.queryTimer);
    const seen = [];
    controller.hub.onEmit((name, ...args) => seen.push([name, ...args]));
    controller.emit('workflow:state', 'idle');
    expect(seen).toEqual([['workflow:state', 'idle']]);
  });
});

describe('pure helpers', () => {
  it('lookupOverride maps numbers only', () => {
    expect(lookupOverride(FEED_OVERRIDE_BYTES, 0)).toBe('\x90');
    expect(lookupOverride(FEED_OVERRIDE_BYTES, -10)).toBe('\x92');
    expect(lookupOverride(FEED_OVERRIDE_BYTES, '10')).toBeUndefined();
    expect(lookupOverride(FEED_OVERRIDE_BYTES, 5)).toBeUndefined();
    expect(lookupOverride(SPINDLE_OVERRIDE_BYTES, -1)).toBe('\x9d');
    expect(lookupOverride(RAPID_OVERRIDE_BYTES, 100)).toBe('\x95');
    expect(lookupOverride(RAPID_OVERRIDE_BYTES, 25)).toBe('\x97');
  });

  it('isRealtimeCommand', () => {
    expect(isRealtimeCommand('?')).toBe(true);
    expect(isRealtimeCommand('\x90')).toBe(true);
    expect(isRealtimeCommand('$G')).toBe(false);
  });

  it('probe file round trip', () => {
    const text = formatProbeFile([{ x: 0, y: 1, z: -0.5 }, { x: 2, y: 3, z: 0.25 }]);
    expect(text).toBe('0 1 -0.5 0 0 0 0 0 0\n2 3 0.25 0 0 0 0 0 0');
    const { probedPositions, minZ, maxZ } = parseProbeFile(text);
    expect(probedPositions).toEqual([{ x: 0, y: 1, z: -0.5 }, { x: 2, y: 3, z: 0.25 }]);
    expect([minZ, maxZ]).toEqual([-0.5, 0.25]);
  });

  it('buildToolChangeProgram reads config in metric/imperial and the policy tail', () => {
    const values = { 'tool.toolChangePolicy': 2, 'tool.toolChangeZ': 25.4 };
    const config = { get: (key, def) => (key in values ? values[key] : def) };
    const metric = buildToolChangeProgram(config, 'G21');
    const imperial = buildToolChangeProgram(config, 'G20');
    expect(metric.context.tool_change_z).toBe('25.400');
    expect(imperial.context.tool_change_z).toBe('1.0000');
    expect(metric.lines[0]).toBe('%wait');
    expect(metric.lines[metric.lines.length - 1]).toBe('%wait 5');
    expect(metric.context.mapWCSToPValue('G55')).toBe(2);
  });

  it('buildContext fills machine state and keeps the bounding box', () => {
    const runner = {
      getMachinePosition: () => ({ x: '1', y: '2', z: '3' }),
      getWorkPosition: () => ({ x: '0.5' }),
      getModalGroup: () => ({ units: 'G21', coolant: ['M7', 'M8'] }),
      getTool: () => '4',
      getParameters: () => ({ G54: 1 }),
    };
    const shared = {};
    const context = buildContext(runner, shared, { xmax: '9' });
    expect(context).toMatchObject({ global: shared, xmax: 9, xmin: 0, mposy: 2, posx: 0.5, posy: 0, tool: 4, params: { G54: 1 } });
    expect(context.modal.coolant).toBe('M7\nM8');
  });
});
