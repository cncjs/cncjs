/* eslint-env jest */
import { createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';

// Proves that server code can consume the `@cncjs-next/shared` workspace package.
describe('@cncjs-next/shared from the server', () => {
  it('reduces server events into the machine state', () => {
    const initial = createInitialMachineState();
    expect(initial.connection.isOpen).toBe(false);

    const opened = reduceMachineEvent(initial, 'serialport:open', {
      port: '/dev/ttyUSB0',
      baudrate: 115200,
      controllerType: 'Grbl',
      inuse: true,
    });
    expect(opened.connection).toMatchObject({
      isOpen: true,
      port: '/dev/ttyUSB0',
      baudrate: 115200,
      controllerType: 'Grbl',
    });

    const running = reduceMachineEvent(opened, 'workflow:state', 'running');
    expect(running.workflow.state).toBe('running');
  });
});
