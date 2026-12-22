/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { getMachineUnits, getMachineWcs, mapMachineToProps } from '../../Probe/machineProps';
import { getMachinePosition, mapMachineToToolProps } from '../machineProps';

const grblState = (units, wcs, activeState = 'Idle', mpos = { x: 1, y: 2, z: 3 }) => ({
  status: { activeState, mpos, wpos: { x: 0, y: 0, z: 0 } },
  parserstate: { modal: { units, wcs } }
});

const open = (type, payload, settings) => {
  const store = createMachineStore();
  store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: type });
  if (settings) {
    store.dispatch('controller:settings', type, settings);
  }
  store.dispatch('controller:state', type, payload);
  return store.getState();
};

describe('machine props for Probe/Autolevel', () => {
  test('Grbl uses the normalized store fields', () => {
    const m = open('Grbl', grblState('G20', 'G56'));
    expect(getMachineUnits(m)).toBe('in');
    expect(getMachineWcs(m)).toBe('G56');
    expect(mapMachineToProps(m)).toEqual({
      port: '/dev/x',
      controllerType: 'Grbl',
      controllerState: null,
      workflowState: 'idle',
      grblActiveState: 'Idle',
      machineUnits: 'in',
      machineWcs: 'G56'
    });
    expect(getMachineUnits(open('Grbl', grblState('G21', 'G54')))).toBe('mm');
  });

  test('Marlin, Smoothie and TinyG read their untouched payload', () => {
    const marlin = open('Marlin', { modal: { units: 'G20', wcs: 'G55' }, pos: { x: 1 } });
    expect(getMachineUnits(marlin)).toBe('in');
    expect(getMachineWcs(marlin)).toBe('G55');
    const smoothie = open('Smoothie', { status: { activeState: 'Idle' }, parserstate: { modal: { units: 'G21', wcs: 'G57' } } });
    expect(getMachineUnits(smoothie)).toBe('mm');
    expect(getMachineWcs(smoothie)).toBe('G57');
    expect(mapMachineToProps(smoothie).controllerState).toBe(smoothie.controller.raw);
    const tinyg = open('TinyG', { sr: { machineState: 3, modal: { units: 'G20', wcs: 'G58' } } });
    expect(getMachineUnits(tinyg)).toBe('in');
    expect(getMachineWcs(tinyg)).toBe('G58');
  });

  test('unknown units and wcs map to null', () => {
    const m = createMachineStore().getState();
    expect(getMachineUnits(m)).toBeNull();
    expect(getMachineWcs(m)).toBeNull();
    expect(getMachineUnits(open('Marlin', { pos: {} }))).toBeNull();
  });
});

describe('machine position for Tool', () => {
  test('Grbl positions are mm from the store (no second conversion)', () => {
    const m = open('Grbl', grblState('G20', 'G54', 'Idle', { x: 1, y: 2, z: 3 }), { settings: { $13: '1' } });
    expect(getMachinePosition(m)).toMatchObject({ x: 25.4, y: 50.8, z: 76.2 });
    const props = mapMachineToToolProps(m);
    expect(props.machineUnits).toBe('in');
    expect(props.isReady).toBe(true);
    expect(props.machinePosition).toBe(m.status.machinePosition);
  });

  test('Marlin and TinyG report mm, Smoothie reports current units', () => {
    expect(getMachinePosition(open('Marlin', { pos: { x: 1, y: 2, z: 3 } }))).toEqual({ x: 1, y: 2, z: 3 });
    expect(getMachinePosition(open('TinyG', { sr: { mpos: { x: 5 } } }))).toEqual({ x: 5 });
    const mm = open('Smoothie', { status: { mpos: { x: 1 } }, parserstate: { modal: { units: 'G21' } } });
    expect(getMachinePosition(mm)).toEqual({ x: 1 });
    const inch = open('Smoothie', { status: { mpos: { x: 1 } }, parserstate: { modal: { units: 'G20' } } });
    expect(getMachinePosition(inch)).toEqual({ x: 25.4 });
  });

  test('nothing is reported before the first state', () => {
    const m = createMachineStore().getState();
    expect(getMachinePosition(m)).toBeUndefined();
    expect(mapMachineToToolProps(m).isReady).toBe(false);
  });
});
