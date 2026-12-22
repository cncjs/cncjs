/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { buildChangePayload, mapMachineToProps } from '../selectors';

describe('Custom widget message payload', () => {
  test('change payload carries port and controller type of the connection', () => {
    const store = createMachineStore();
    expect(buildChangePayload(mapMachineToProps(store.getState()))).toEqual({ port: '', controller: '' });

    store.dispatch('serialport:open', { port: '/dev/ttyUSB0', baudrate: 115200, controllerType: 'Grbl' });
    expect(buildChangePayload(mapMachineToProps(store.getState()))).toEqual({
      port: '/dev/ttyUSB0',
      controller: 'Grbl'
    });

    store.dispatch('serialport:close', {});
    expect(buildChangePayload(mapMachineToProps(store.getState()))).toEqual({ port: '', controller: '' });
  });

  test('mapped props stay stable while unrelated state changes', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    const before = mapMachineToProps(store.getState());
    store.dispatch('workflow:state', 'running');
    expect(mapMachineToProps(store.getState())).toEqual(before);
  });
});
