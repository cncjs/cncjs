/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { NOTIFICATION_M6_TOOL_CHANGE } from '../constants';
import {
  mapMachineToProps,
  getControllerState,
  getReportedUnits,
  getPositions,
  getSenderView
} from '../machineView';

const grblState = {
  status: { activeState: 'Run', mpos: { x: '1.000', y: '2.000', z: '3.000' }, wpos: { x: '0.500', y: '1.000', z: '2.000' } },
  parserstate: { modal: { units: 'G21' } }
};

describe('Visualizer machineView', () => {
  test('Grbl is read from the normalized store fields', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('controller:state', 'Grbl', grblState);
    store.dispatch('workflow:state', 'running');
    const props = mapMachineToProps(store.getState());
    expect(props.port).toBe('/dev/x');
    expect(props.controllerType).toBe('Grbl');
    expect(props.workflowState).toBe('running');
    expect(getControllerState(props)).toEqual({ status: { activeState: 'Run' } });
    expect(getReportedUnits(props)).toBe('mm');
    const { machinePosition, workPosition } = getPositions(props, 'mm');
    expect(machinePosition).toMatchObject({ x: 1, y: 2, z: 3 });
    expect(workPosition).toMatchObject({ x: 0.5, y: 1, z: 2 });
  });

  test('rapid rates for the simulation come from $110..$112, null when unknown', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    expect(mapMachineToProps(store.getState())).toMatchObject({ rapidX: null, rapidY: null, rapidZ: null });
    store.dispatch('controller:settings', 'Grbl', { version: '1.1h', settings: { $110: '2000', $111: '1500.000', $112: '500' } });
    expect(mapMachineToProps(store.getState())).toMatchObject({ rapidX: 2000, rapidY: 1500, rapidZ: 500 });
  });

  test('closing the port clears everything', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('controller:state', 'Grbl', grblState);
    store.dispatch('serialport:close', { port: '/dev/x' });
    const props = mapMachineToProps(store.getState());
    expect(props.port).toBe('');
    expect(getControllerState(props)).toBeNull();
    expect(getPositions(props, 'mm').workPosition).toEqual({ x: '0.000', y: '0.000', z: '0.000' });
  });

  test('Marlin and TinyG keep their raw unit handling', () => {
    const marlin = { controllerType: 'Marlin', raw: { pos: { x: '1', y: '2', z: '3' }, modal: { units: 'G20' } } };
    expect(getReportedUnits(marlin)).toBe('in');
    expect(getPositions(marlin, 'in').workPosition.x).toBeCloseTo(25.4);
    const tinyg = { controllerType: 'TinyG', raw: { sr: { mpos: { x: 10 }, wpos: { x: 1 }, modal: { units: 'G20' } } } };
    const { machinePosition, workPosition } = getPositions(tinyg, 'in');
    expect(machinePosition.x).toBe(10);
    expect(workPosition.x).toBeCloseTo(25.4);
    expect(getControllerState(tinyg)).toBe(tinyg.raw);
  });

  test('sender status maps to progress and hold notifications', () => {
    const base = { name: 'a.nc', size: 1, total: 4, sent: 2, received: 1 };
    expect(getSenderView({ ...base, hold: false })).toEqual({
      gcode: base,
      notification: { type: '', data: '' }
    });
    expect(getSenderView({ ...base, hold: true, holdReason: { data: 'M6', msg: 'T1' } }).notification)
      .toEqual({ type: NOTIFICATION_M6_TOOL_CHANGE, data: 'T1' });
    expect(getSenderView({ ...base, hold: true, holdReason: { err: true, msg: 'boom' } }).notification.data).toBe('boom');
  });
});
