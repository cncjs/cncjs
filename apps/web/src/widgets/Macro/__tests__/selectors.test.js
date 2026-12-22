/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { canClickMacro, mapMachineToProps } from '../selectors';

const grbl = (activeState) => ({
  status: { activeState, mpos: { x: 0, y: 0, z: 0 }, wpos: { x: 0, y: 0, z: 0 } },
  parserstate: { modal: { units: 'G21' } }
});

const open = (controllerType = 'Grbl') => {
  const store = createMachineStore();
  store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType });
  return store;
};

describe('canClickMacro', () => {
  test('false without a port or controller state', () => {
    expect(canClickMacro(createMachineStore().getState())).toBe(false);
    expect(canClickMacro(open().getState())).toBe(false);
  });

  test.each([
    ['Idle', true], ['Run', true], ['Hold:0', false], ['Alarm', false], ['Door:0', false]
  ])('Grbl %s -> %s', (activeState, expected) => {
    const store = open();
    store.dispatch('controller:state', 'Grbl', grbl(activeState));
    expect(canClickMacro(store.getState())).toBe(expected);
  });

  test('false while the workflow is running, true when paused', () => {
    const store = open();
    store.dispatch('controller:state', 'Grbl', grbl('Idle'));
    store.dispatch('workflow:state', 'running');
    expect(canClickMacro(store.getState())).toBe(false);
    store.dispatch('workflow:state', 'paused');
    expect(canClickMacro(store.getState())).toBe(true);
    expect(mapMachineToProps(store.getState())).toEqual({ canClick: true, workflowState: 'paused' });
  });

  test('Smoothie reads the raw payload', () => {
    const store = open('Smoothie');
    store.dispatch('controller:state', 'Smoothie', { status: { activeState: 'Idle' } });
    expect(canClickMacro(store.getState())).toBe(true);
    store.dispatch('controller:state', 'Smoothie', { status: { activeState: 'Alarm' } });
    expect(canClickMacro(store.getState())).toBe(false);
  });

  test('TinyG reads sr.machineState', () => {
    const store = open('TinyG');
    store.dispatch('controller:state', 'TinyG', { sr: { machineState: 3 } });
    expect(canClickMacro(store.getState())).toBe(true);
    store.dispatch('controller:state', 'TinyG', { sr: { machineState: 99 } });
    expect(canClickMacro(store.getState())).toBe(false);
  });

  test('Marlin has no machine state: any open port works', () => {
    const store = open('Marlin');
    store.dispatch('controller:state', 'Marlin', { pos: {} });
    expect(canClickMacro(store.getState())).toBe(true);
  });

  test('false after the port closes', () => {
    const store = open();
    store.dispatch('controller:state', 'Grbl', grbl('Idle'));
    store.dispatch('serialport:close', {});
    expect(canClickMacro(store.getState())).toBe(false);
  });
});
