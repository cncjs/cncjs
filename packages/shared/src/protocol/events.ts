import type {
  Ack,
  AutolevelUpdatePayload,
  ControllerType,
  Context,
  FeederStatus,
  OpenOptions,
  PortInfo,
  ProtocolError,
  SenderStatus,
  SerialPortOpenPayload,
  StartupPayload,
  WorkflowState,
  WriteContext,
} from './common';
import type { KeypadLearnResult, KeypadStatus } from '../keypad/types';
import type { CommandName, CommandArgs } from './commands';
import type { MachineStateEvent, SessionResumeResult } from './planned';

/**
 * Server -> client events as emitted today (wire format: positional arguments).
 * Written as Socket.IO 4 `ListenEvents`-style signatures.
 */
export interface ServerToClientEvents {
  startup(payload: StartupPayload): void;
  'config:change'(config: Record<string, unknown>): void;
  'task:start'(taskId: string): void;
  'task:finish'(taskId: string, exitCode: number | null): void;
  /** `err` is a `ProtocolError`; servers before 2.7c sent an Error that arrived as `{}`. */
  'task:error'(taskId: string, err: ProtocolError | Record<string, never>): void;
  'serialport:list'(ports: PortInfo[]): void;
  'serialport:change'(payload: { port: string; inuse: boolean }): void;
  'serialport:open'(payload: SerialPortOpenPayload): void;
  /** `reason: 'lost'` = the connection dropped unexpectedly (Grbl, B12); a user close has no reason. */
  'serialport:close'(payload: { port: string; inuse: false; reason?: 'lost' }): void;
  /** `err` is a `ProtocolError` for every controller; servers before 2.7c sent an Error from Marlin/Smoothie/TinyG that arrived as `{}`. */
  'serialport:error'(payload: { port: string; err: ProtocolError | Record<string, never> }): void;
  'serialport:read'(line: string): void;
  'serialport:write'(data: string, context: WriteContext): void;
  'gcode:load'(name: string, gcode: string, context: Context): void;
  'gcode:unload'(): void;
  'feeder:status'(status: FeederStatus): void;
  'sender:status'(status: SenderStatus): void;
  'workflow:state'(state: WorkflowState): void;
  'controller:settings'(type: ControllerType, settings: unknown): void;
  'controller:state'(type: ControllerType, state: unknown): void;
  /** Grbl only (capability `machine:state`): the server-normalized MachineState, throttled to <= 10 Hz. */
  'machine:state'(payload: MachineStateEvent): void;
  /** Declared by the client but never emitted by the server. */
  message(...args: unknown[]): void;
  'watchdir:change'(payload: { file: string }): void;
  'autolevel:update'(payload: AutolevelUpdatePayload): void;
  'autolevel:complete'(): void;
  /** A `command`, `write` or `writeln` could not be served (port not open) and carried no acknowledgement. */
  'protocol:error'(error: ProtocolError): void;
  /** Wireless keypad service (docs/keypad.md): sent to every client on connect and on every change. */
  'keypad:status'(status: KeypadStatus): void;
}

/** Socket.IO connection lifecycle events that the client wrapper forwards (not sent by the server; the reconnect* ones come from the Manager in Socket.IO 4). */
export interface SocketLifecycleEvents {
  connect(): void;
  connect_error(err: unknown): void;
  connect_timeout(timeout: unknown): void;
  error(err: unknown): void;
  disconnect(reason: string): void;
  reconnect(attempt: number): void;
  reconnect_attempt(attempt: number): void;
  reconnecting(attempt: number): void;
  reconnect_error(err: unknown): void;
  reconnect_failed(): void;
}

/**
 * Client -> server events as handled today (CNCEngine). `command` carries the sub-command
 * tables of `./commands`.
 */
export interface ClientToServerEvents {
  list(callback?: (...args: unknown[]) => void): void;
  /** Always acknowledged, for every controller type: `ack(null)` once attached to the open port, else `ack(ProtocolError)`. */
  open(port: string, options: OpenOptions, ack?: Ack): void;
  close(port: string, ack?: Ack): void;
  command<K extends CommandName>(port: string, cmd: K, ...args: CommandArgs<K>): void;
  write(port: string, data: string, context?: WriteContext): void;
  writeln(port: string, data: string, context?: WriteContext): void;
  /**
   * Re-attach this socket to the open port(s) after a reconnect (server capability `session:resume`). `port`
   * limits it to one port, without it every open port is attached. The server replays the controller state
   * (Grbl: ending with `machine:state`) exactly as for `open`. `attached` is empty when the port is no longer open.
   */
  'session:resume'(request: { port?: string } | undefined, ack: Ack<SessionResumeResult>): void;
  /** The next key press of the keypad is answered with its name and does NOT trigger an action. Times out after 15 s. */
  'keypad:learn'(ack: Ack<KeypadLearnResult>): void;
  /** Ends a pending `keypad:learn` of this socket (its ack gets `ERR_KEYPAD_LEARN_CANCELLED`). */
  'keypad:learn:cancel'(): void;
}

export const SERVER_EVENT_NAMES = [
  'startup',
  'config:change',
  'task:start',
  'task:finish',
  'task:error',
  'serialport:list',
  'serialport:change',
  'serialport:open',
  'serialport:close',
  'serialport:error',
  'serialport:read',
  'serialport:write',
  'gcode:load',
  'gcode:unload',
  'feeder:status',
  'sender:status',
  'workflow:state',
  'controller:settings',
  'controller:state',
  'machine:state',
  'message',
  'watchdir:change',
  'autolevel:update',
  'autolevel:complete',
  'protocol:error',
  'keypad:status',
] as const satisfies ReadonlyArray<keyof ServerToClientEvents>;

export const SOCKET_LIFECYCLE_EVENT_NAMES = [
  'connect',
  'connect_error',
  'connect_timeout',
  'error',
  'disconnect',
  'reconnect',
  'reconnect_attempt',
  'reconnecting',
  'reconnect_error',
  'reconnect_failed',
] as const satisfies ReadonlyArray<keyof SocketLifecycleEvents>;

export const CLIENT_EVENT_NAMES = [
  'list', 'open', 'close', 'command', 'write', 'writeln', 'session:resume', 'keypad:learn', 'keypad:learn:cancel',
] as const satisfies ReadonlyArray<keyof ClientToServerEvents>;
