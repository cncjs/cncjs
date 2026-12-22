/**
 * Additive protocol extensions.
 *
 * `machine:state` is implemented by the Grbl controller since 2.4 (advertised in
 * `serialport:open.capabilities`). `session:resume` and `protocol:error` are implemented by the server
 * since 2.7c; `session:resume` is announced in `startup.capabilities`. A client must check the capability
 * before relying on an extension.
 */
import type { PortInfo } from './common';
import type { MachineState } from '../machine';

/** Payload of the `machine:state` event (Grbl, capability `machine:state`): the server-reduced MachineState with a sequence number. */
export interface MachineStateEvent {
  seq: number;
  state: MachineState;
}

/** Answer of `session:resume`: the ports that are open on the server, and those this socket is now attached to. */
export interface SessionResumeResult {
  ports: PortInfo[];
  attached: string[];
}
