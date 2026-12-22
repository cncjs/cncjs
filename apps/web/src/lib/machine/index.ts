import { createMachineStore } from '@cncjs-next/shared/machine';
import controller from 'app/lib/controller';
import { bindController } from './bindController';
import { createMachineLink } from './link';

export * from '@cncjs-next/shared/machine';
export { bindController, type ControllerLike, type MachineSnapshot } from './bindController';
export { createMachineLink, type MachineLink, type MachineLinkState, type MachineSource } from './link';

/** App-wide singleton, bound once to the socket controller at import time. */
export const machine = createMachineStore();

/** Where the store's state comes from (`server` snapshots or `local` reducer) and the last seq. */
export const machineLink = createMachineLink();

bindController(controller, machine, machineLink);

export default machine;
