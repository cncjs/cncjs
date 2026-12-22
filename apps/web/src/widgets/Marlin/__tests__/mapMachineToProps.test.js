/* eslint-env jest */
import { createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';
import mapMarlin from '../mapMachineToProps';
import mapSmoothie from '../../Smoothie/mapMachineToProps';
import mapTinyG from '../../TinyG/mapMachineToProps';

// Shapes follow the runners' getState()/settings payloads (MarlinRunner, SmoothieRunner, TinyGRunner)
const payloads = {
  Marlin: {
    mapper: mapMarlin,
    state: {
      pos: { x: '0.000', y: '0.000', z: '0.000', e: '0.000' },
      modal: { motion: 'G0', units: 'G21', distance: 'G90', feedrate: 'G94', spindle: 'M5' },
      speedFactor: 100,
      extruderFactor: 100,
      temperature: { b: '25.0', e: '210.0', r: '0' },
      ovF: 100
    },
    settings: { version: '1.1.0', axes: { x: 80, y: 80 }, ranges: { x: [0, 200] } }
  },
  Smoothie: {
    mapper: mapSmoothie,
    state: {
      status: { activeState: 'Idle', mpos: { x: '0.000', y: '0.000', z: '0.000' }, wpos: { x: '0.000', y: '0.000', z: '0.000' } },
      parserstate: { modal: { motion: 'G0', wcs: 'G54' }, tool: '0', feedrate: '0', spindle: '0' }
    },
    settings: { version: 'Build version: edge-3b0c', axes: { x: 80 } }
  },
  TinyG: {
    mapper: mapTinyG,
    state: { sr: { machineState: 3, posx: 1, posy: 2, posz: 3, vel: 0 }, pwr: { 1: 0 }, hp: { x: 1 } },
    settings: { fv: 0.99, fb: 441.1, mfo: 1, mto: 1, sso: 1 }
  }
};

const open = (controllerType) => reduceMachineEvent(createInitialMachineState(), 'serialport:open', { port: '/dev/x', baudrate: 115200, controllerType });

describe.each(Object.keys(payloads))('%s widget mapping', (type) => {
  const { mapper, state, settings } = payloads[type];
  const feed = (machine) => reduceMachineEvent(reduceMachineEvent(machine, 'controller:settings', type, settings), 'controller:state', type, state);

  test('hands over the untouched raw payloads and connection', () => {
    const props = mapper(feed(open(type)));
    expect(props.machineIsOpen).toBe(true);
    expect(props.openControllerType).toBe(type);
    expect(props.port).toBe('/dev/x');
    expect(props.controllerType).toBe(type);
    expect(props.controllerState).toBe(state);
    expect(props.controllerSettings).toBe(settings);
  });

  test('empty objects before the first payload and after close', () => {
    const fresh = mapper(open(type));
    expect(fresh.controllerState).toEqual({});
    expect(fresh.controllerSettings).toEqual({});
    const closed = mapper(reduceMachineEvent(feed(open(type)), 'serialport:close', { port: '/dev/x' }));
    expect(closed.machineIsOpen).toBe(false);
    expect(closed.controllerState).toEqual({});
    expect(closed.controllerSettings).toEqual({});
  });

  test('ignores payloads of other controllers', () => {
    const other = type === 'Marlin' ? 'Grbl' : 'Marlin';
    const props = mapper(reduceMachineEvent(open(other), 'controller:state', other, { foo: 1 }));
    expect(props.controllerType).toBe(other);
    expect(props.controllerState).toEqual({});
    expect(props.controllerSettings).toEqual({});
  });

  test('props stay shallow-equal on unrelated store changes', () => {
    const base = feed(open(type));
    const a = mapper(base);
    const b = mapper(reduceMachineEvent(base, 'workflow:state', 'running'));
    expect(Object.keys(a).every(key => Object.is(a[key], b[key]))).toBe(true);
    const c = mapper(open(type));
    const d = mapper(reduceMachineEvent(open(type), 'workflow:state', 'running'));
    expect(Object.is(c.controllerState, d.controllerState)).toBe(true);
  });
});
