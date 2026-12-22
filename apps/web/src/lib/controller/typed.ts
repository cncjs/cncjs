import type {
  Ack,
  OpenOptions,
  PortInfo,
  ServerToClientEvents,
  SocketLifecycleEvents,
  WriteContext,
} from '@cncjs-next/shared/protocol';
import { createCommands, type CommandTransport } from './commands';

type Listener = (...args: any[]) => void;

/** The part of the legacy `Controller` instance the typed wrapper needs. */
export interface LegacyController extends CommandTransport {
  readonly connected: boolean;
  port: string;
  addListener(eventName: string, listener: Listener): boolean;
  removeListener(eventName: string, listener: Listener): boolean;
  openPort(port: string, options?: object, callback?: Listener): void;
  closePort(port: string, callback?: Listener): void;
  listPorts(callback?: Listener): void;
  write(data: string, context?: object): void;
  writeln(data: string, context?: object): void;
}

type EventMap = ServerToClientEvents & SocketLifecycleEvents;

/**
 * Typed view over the existing controller instance. Delegates everything; the untyped
 * `controller` keeps working unchanged next to it.
 */
export const createTypedController = (controller: LegacyController) => ({
  commands: createCommands(controller),
  get connected() {
    return controller.connected;
  },
  get port() {
    return controller.port;
  },
  addListener: <K extends keyof EventMap>(eventName: K, listener: EventMap[K]): boolean => (
    controller.addListener(eventName, listener as Listener)
  ),
  removeListener: <K extends keyof EventMap>(eventName: K, listener: EventMap[K]): boolean => (
    controller.removeListener(eventName, listener as Listener)
  ),
  openPort: (port: string, options: OpenOptions, ack?: Ack) => controller.openPort(port, options, ack),
  closePort: (port: string, ack?: Ack) => controller.closePort(port, ack),
  listPorts: (callback?: (ports?: PortInfo[]) => void) => controller.listPorts(callback),
  write: (data: string, context?: WriteContext) => controller.write(data, context),
  writeln: (data: string, context?: WriteContext) => controller.writeln(data, context),
});

export type TypedController = ReturnType<typeof createTypedController>;
