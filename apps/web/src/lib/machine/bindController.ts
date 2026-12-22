import {
  MACHINE_EVENT_NAMES,
  type MachineState,
  type ControllerType,
  type MachineEventName,
  type MachineStore,
  type WorkflowState,
} from '@cncjs-next/shared/machine';
import { createMachineLink, type MachineLink } from './link';

/** The subset of `app/lib/controller` the binding needs. */
export interface ControllerLike {
  addListener(eventName: string, listener: (...args: any[]) => void): boolean;
  removeListener(eventName: string, listener: (...args: any[]) => void): boolean;
  /** Cached by the controller: current port ('' when closed) and controller type. */
  port?: string;
  type?: ControllerType;
  /** Capabilities announced on `serialport:open` and the last `machine:state` payload (PLAN 2.5). */
  capabilities?: string[];
  machineSnapshot?: MachineSnapshot | null;
  state?: unknown;
  settings?: unknown;
  workflow?: { state: string };
}

export interface MachineSnapshot {
  seq: number;
  state: MachineState;
}

export const MACHINE_STATE_CAPABILITY = 'machine:state';

export const hasMachineStateCapability = (payload: unknown): boolean => {
  const capabilities = (payload as { capabilities?: unknown } | null | undefined)?.capabilities;
  return Array.isArray(capabilities) && capabilities.includes(MACHINE_STATE_CAPABILITY);
};

const isSnapshot = (payload: unknown): payload is MachineSnapshot => {
  const p = payload as Partial<MachineSnapshot> | null | undefined;
  return typeof p === 'object' && p !== null && typeof p.seq === 'number' && typeof p.state === 'object' && p.state !== null;
};

const isNonEmpty = (value: unknown): boolean => (
  typeof value === 'object' && value !== null && Object.keys(value).length > 0
);

/**
 * Feeds the store from the controller's socket events.
 *
 * Two sources, chosen per open port:
 * - `server`: the port's `serialport:open` announced the `machine:state` capability (Grbl). The
 *   store takes the server's snapshots (stale `seq` ignored) and the legacy events are not reduced.
 * - `local`: no capability (Marlin, Smoothie, TinyG, older servers). The legacy events go through
 *   the shared reducer, as before.
 * `serialport:close` always returns to `local` and clears the store. The binding also replays what the
 * controller has already cached, so a late binding starts up to date. Returns an unbind function.
 */
export const bindController = (
  controller: ControllerLike,
  store: MachineStore,
  link: MachineLink = createMachineLink(),
): (() => void) => {
  const dispatch = store.dispatch as (name: string, ...rest: unknown[]) => void;

  const setSource = (source: 'local' | 'server') => link.set({ source, seq: -1 });

  const applySnapshot = (payload: unknown) => {
    const current = link.get();
    if (current.source !== 'server' || !isSnapshot(payload) || payload.seq < current.seq) {
      return;
    }
    link.set({ source: 'server', seq: payload.seq });
    store.replace(payload.state);
  };

  const handlers = MACHINE_EVENT_NAMES.map((eventName: MachineEventName) => {
    const handler = (...args: unknown[]) => {
      if (eventName === 'serialport:open') {
        setSource(hasMachineStateCapability(args[0]) ? 'server' : 'local');
      } else if (eventName === 'serialport:close') {
        setSource('local');
      } else if (link.get().source === 'server') {
        return; // reduced by the server
      }
      dispatch(eventName, ...args);
    };
    controller.addListener(eventName, handler);
    return { eventName, handler };
  });

  const onSnapshot = (payload: unknown) => applySnapshot(payload);
  // A new connection (also a reconnect to a restarted server) starts a new seq series
  const onConnect = () => link.set({ source: link.get().source, seq: -1 });
  controller.addListener('machine:state', onSnapshot);
  controller.addListener('connect', onConnect);

  if (controller.port) {
    const server = (controller.capabilities ?? []).includes(MACHINE_STATE_CAPABILITY);
    setSource(server ? 'server' : 'local');
    store.dispatch('serialport:open', { port: controller.port, controllerType: controller.type });
    if (server) {
      applySnapshot(controller.machineSnapshot);
    } else {
      if (controller.type && isNonEmpty(controller.settings)) {
        store.dispatch('controller:settings', controller.type, controller.settings);
      }
      if (controller.type && isNonEmpty(controller.state)) {
        store.dispatch('controller:state', controller.type, controller.state);
      }
      if (controller.workflow) {
        store.dispatch('workflow:state', controller.workflow.state as WorkflowState);
      }
    }
  }

  return () => {
    handlers.forEach(({ eventName, handler }) => controller.removeListener(eventName, handler));
    controller.removeListener('machine:state', onSnapshot);
    controller.removeListener('connect', onConnect);
  };
};
