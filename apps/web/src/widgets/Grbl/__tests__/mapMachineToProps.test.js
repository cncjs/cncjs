/* eslint-env jest */
import { createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';
import mapGrbl from '../mapMachineToProps';
import mapSpindle from '../../Spindle/mapMachineToProps';
import mapLaser from '../../Laser/mapMachineToProps';

const grblState = {
  status: {
    activeState: 'Run',
    mpos: { x: '1.000', y: '2.000', z: '3.000' },
    wpos: { x: '1.000', y: '2.000', z: '3.000' },
    buf: { planner: 15, rx: 100 },
    feedrate: 500,
    spindle: 1200,
    ov: [110, 100, 90]
  },
  parserstate: {
    modal: { motion: 'G1', wcs: 'G54', plane: 'G17', units: 'G21', distance: 'G90', feedrate: 'G94', program: 'M0', spindle: 'M3', coolant: ['M7', 'M8'] },
    tool: '2',
    feedrate: '500',
    spindle: '1200'
  }
};

const open = (controllerType) => reduceMachineEvent(createInitialMachineState(), 'serialport:open', { port: '/dev/x', baudrate: 115200, controllerType });
const withGrbl = () => reduceMachineEvent(reduceMachineEvent(open('Grbl'), 'controller:settings', 'Grbl', { settings: { $32: '1' } }), 'controller:state', 'Grbl', grblState);

describe('Grbl widget mapping', () => {
  test('Grbl state is exposed normalized, raw payloads for the info modal', () => {
    const props = mapGrbl(withGrbl());
    expect(props.machineIsOpen).toBe(true);
    expect(props.openControllerType).toBe('Grbl');
    expect(props.status.activeState).toBe('Run');
    expect(props.status.overrides).toEqual({ feed: 110, rapid: 100, spindle: 90 });
    expect(props.modalGroups.motion).toBe('G1');
    expect(props.controllerState).toBe(grblState);
  });

  test('modal groups stay empty until a parser state arrived', () => {
    const state = reduceMachineEvent(open('Grbl'), 'controller:state', 'Grbl', { status: grblState.status });
    expect(mapGrbl(state).modalGroups).toBeNull();
    expect(mapGrbl(state).status.activeState).toBe('Run');
  });

  test('no Grbl data for other controllers', () => {
    const state = reduceMachineEvent(open('Marlin'), 'controller:state', 'Marlin', { pos: {} });
    const props = mapGrbl(state);
    expect(props.status).toBeNull();
    expect(props.modalGroups).toBeNull();
    expect(props.controllerType).toBe('Marlin');
  });

  test('props stay shallow-equal on unrelated store changes', () => {
    const base = withGrbl();
    const a = mapGrbl(base);
    const b = mapGrbl(reduceMachineEvent(base, 'workflow:state', 'running'));
    expect(Object.keys(a).every(key => Object.is(a[key], b[key]))).toBe(true);
  });
});

describe('Spindle widget mapping', () => {
  test('Grbl modal and active state come from the normalized fields', () => {
    const props = mapSpindle(withGrbl());
    expect(props.grblActiveState).toBe('Run');
    expect(props.modalSpindle).toBe('M3');
    expect(props.modalCoolant).toEqual(['M7', 'M8']);
    expect(props.workflowState).toBe('idle');
  });

  test('Smoothie / Marlin / TinyG modal is read from the raw payload', () => {
    const smoothie = reduceMachineEvent(open('Smoothie'), 'controller:state', 'Smoothie', { status: { activeState: 'Idle' }, parserstate: { modal: { spindle: 'M4', coolant: 'M8' } } });
    expect(mapSpindle(smoothie)).toMatchObject({ modalSpindle: 'M4', modalCoolant: 'M8', controllerType: 'Smoothie' });
    const marlin = reduceMachineEvent(open('Marlin'), 'controller:state', 'Marlin', { modal: { spindle: 'M3' } });
    expect(mapSpindle(marlin).modalSpindle).toBe('M3');
    const tinyg = reduceMachineEvent(open('TinyG'), 'controller:state', 'TinyG', { sr: { machineState: 3, modal: { spindle: 'M5', coolant: 'M9' } } });
    expect(mapSpindle(tinyg)).toMatchObject({ modalSpindle: 'M5', modalCoolant: 'M9' });
  });

  test('defaults to empty strings before any state', () => {
    expect(mapSpindle(open('Marlin'))).toMatchObject({ modalSpindle: '', modalCoolant: '' });
  });
});

describe('Laser widget mapping', () => {
  test('Grbl spindle override comes from the store', () => {
    expect(mapLaser(withGrbl()).grblSpindleOverride).toBe(90);
  });

  test('other controllers pass raw state and settings', () => {
    let state = reduceMachineEvent(open('TinyG'), 'controller:settings', 'TinyG', { sso: 1.1 });
    state = reduceMachineEvent(state, 'controller:state', 'TinyG', { sr: {} });
    const props = mapLaser(state);
    expect(props.controllerSettings).toEqual({ sso: 1.1 });
    expect(props.controllerState).toEqual({ sr: {} });
  });
});
