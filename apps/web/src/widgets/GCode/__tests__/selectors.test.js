/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { getDisplayUnits, getSenderStats, mapMachineToProps } from '../selectors';

const grblState = (units) => ({
  status: { activeState: 'Idle', mpos: { x: 0, y: 0, z: 0 }, wpos: { x: 0, y: 0, z: 0 } },
  parserstate: { modal: { motion: 'G0', wcs: 'G54', plane: 'G17', units, distance: 'G90', feedrate: 'G94', spindle: 'M5', coolant: 'M9' }, tool: '0', feedrate: '0', spindle: '0' }
});

const senderStatus = {
  sp: '1',
hold: false,
holdReason: null,
name: 'square.nc',
context: {},
size: 100,
  total: 10,
sent: 7,
received: 5,
startTime: 1000,
finishTime: 0,
elapsedTime: 300,
remainingTime: 200
};

describe('GCode selectors', () => {
  test('empty store: metric, zero stats', () => {
    const store = createMachineStore();
    expect(mapMachineToProps(store.getState())).toEqual({
      units: 'mm', total: 0, sent: 0, received: 0, startTime: 0, finishTime: 0, elapsedTime: 0, remainingTime: 0
    });
  });

  test('Grbl units follow the normalized modal state', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('controller:state', 'Grbl', grblState('G20'));
    expect(getDisplayUnits(store.getState())).toBe('in');
    store.dispatch('controller:state', 'Grbl', grblState('G21'));
    expect(getDisplayUnits(store.getState())).toBe('mm');
  });

  test('non-Grbl controllers read units from the raw payload', () => {
    const marlin = { controller: { type: 'Marlin', raw: { modal: { units: 'G20' } } }, modal: null };
    const smoothie = { controller: { type: 'Smoothie', raw: { parserstate: { modal: { units: 'G20' } } } }, modal: null };
    const tinyg = { controller: { type: 'TinyG', raw: { sr: { modal: { units: 'G20' } } } }, modal: null };
    const unknown = { controller: { type: 'Marlin', raw: {} }, modal: null };
    expect([marlin, smoothie, tinyg].map(getDisplayUnits)).toEqual(['in', 'in', 'in']);
    expect(getDisplayUnits(unknown)).toBe('mm');
  });

  test('sender stats map sender:status and reset on close', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('sender:status', senderStatus);
    expect(getSenderStats(store.getState())).toEqual({
      total: 10, sent: 7, received: 5, startTime: 1000, finishTime: 0, elapsedTime: 300, remainingTime: 200
    });
    store.dispatch('serialport:close', {});
    expect(getSenderStats(store.getState()).total).toBe(0);
  });
});
