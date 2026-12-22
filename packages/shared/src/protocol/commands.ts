import type {
  Ack,
  AutolevelStartParams,
  AutolevelProbePosition,
  Context,
  ControllerType,
  SenderStatus,
} from './common';

/**
 * `jog:start` payload (Grbl): hold-to-jog with a server-side dead-man switch. `axes` holds a direction per
 * axis (-1, 0 or 1), `feedrate` is in `units` per minute. The server STREAMS short `$J=` segments (about 60 ms
 * of motion each, never more than a few mm ahead of the machine, within the travel `$130..$133`; at most
 * 1000 mm when Grbl has no envelope) and ends the jog (0x85, then `G4P0`) unless `jog:heartbeat` arrives at
 * least every 300 ms (the client sends one every 100 ms), the socket disconnects or `jog:cancel` arrives.
 * A new `jog:start` is refused with `ERR_JOG_STOPPING` until the previous jog finished stopping.
 */
export interface JogStartParams {
  axes: Partial<Record<'x' | 'y' | 'z', -1 | 0 | 1>>;
  feedrate: number;
  units?: 'mm' | 'in';
}
export interface JogStartResult { id: string }
export interface JogSessionRef { id: string }

/** Error codes of the `jog:start` acknowledgement (`{code, message}`). */
export const JOG_ERROR_CODES = [
  'ERR_JOG_NOT_ALLOWED', 'ERR_JOG_INVALID', 'ERR_JOG_LIMIT', 'ERR_JOG_STOPPING', 'ERR_JOG_BUSY',
] as const;
export type JogErrorCode = typeof JOG_ERROR_CODES[number];

/** Override value. `0` resets to 100 %, `+-1` is fine, `+-10` coarse (feed and spindle). */
export type StepOverride = 0 | 1 | -1 | 10 | -10;
export type RapidOverride = 0 | 25 | 50 | 100;

/** Result of `autolevel:getProbeState`. */
export interface AutolevelProbeStateResult { state: unknown }
export interface ApplyProbeCompensationParams { gcode: string; probeData: AutolevelProbePosition[] }

/**
 * Arguments of every `command` sub-command as the wire carries them today
 * (`socket.emit('command', port, cmd, ...args)`).
 *
 * Callbacks of `gcode:load` and `macro:*` may sit in the position of `context`; both forms are typed.
 */
export interface CommandMap {
  // G-code sender
  'gcode:load': [name: string, gcode: string, ack?: Ack<SenderStatus>]
    | [name: string, gcode: string, context: Context, ack?: Ack<SenderStatus>];
  'gcode:unload': [];
  'gcode:start': [];
  'gcode:stop': [options?: { force?: boolean }];
  'gcode:pause': [];
  'gcode:resume': [];
  // Deprecated aliases (the server logs a warning and delegates)
  start: [];
  stop: [options?: { force?: boolean }];
  pause: [];
  resume: [];
  // Feeder
  'feeder:feed': [commands: string | string[], context?: Context];
  'feeder:start': [];
  'feeder:stop': [];
  // Realtime and machine commands
  feedhold: [];
  cyclestart: [];
  statusreport: [];
  homing: [];
  sleep: [];
  unlock: [];
  reset: [];
  jogCancel: [];
  /** Closes and reopens the port after `machine:state` reported `health.responding: false` (Grbl resets). */
  reconnect: [ack?: Ack<void>];
  // Jog dead-man switch (Grbl)
  'jog:start': [params: JogStartParams, ack?: Ack<JogStartResult>];
  'jog:heartbeat': [session: JogSessionRef];
  'jog:cancel': [session: JogSessionRef, ack?: Ack<{ cancelled: boolean }>];
  feedOverride: [value?: StepOverride];
  spindleOverride: [value?: StepOverride];
  rapidOverride: [value?: RapidOverride];
  'lasertest:on': [power?: number, durationMs?: number, maxS?: number];
  'lasertest:off': [];
  // Marlin only
  'laser:on': [power?: number, maxS?: number];
  'motor:enable': [];
  'motor:disable': [];
  // TinyG only
  'energizeMotors:on': [];
  'energizeMotors:off': [];
  // Raw G-code through the feeder (how the client jogs, zeroes, probes, ...)
  gcode: [commands: string | string[], context?: Context];
  // Macros
  'macro:run': [id: string, ack?: Ack] | [id: string, context: Context, ack?: Ack];
  'macro:load': [id: string, ack?: Ack] | [id: string, context: Context, ack?: Ack];
  // Watch directory
  'watchdir:load': [file: string, ack?: Ack<SenderStatus>];
  // Tool change (server-internal in practice)
  'tool:change': [];
  // Autolevel
  'autolevel:start': [params: AutolevelStartParams];
  'autolevel:stop': [];
  'autolevel:getProbeState': [unused: null, ack: Ack<AutolevelProbeStateResult>];
  'autolevel:loadFromFile': [filepath: string, ack?: Ack];
  'autolevel:saveToFile': [filepath: string, ack?: Ack];
  'autolevel:applyProbeCompensation': [
    params: ApplyProbeCompensationParams,
    ack: Ack<{ compensatedGcode: string }>,
  ];
}

export type CommandName = keyof CommandMap;
export type CommandArgs<K extends CommandName> = CommandMap[K];

/** Discriminated union of every command: `{cmd, args}`. */
export type Command = {
  [K in CommandName]: { cmd: K; args: CommandMap[K] };
}[CommandName];

/** Support matrix (G = Grbl, M = Marlin, S = Smoothie, T = TinyG). */
type Supported = readonly ControllerType[];
const ALL: Supported = ['Grbl', 'Marlin', 'Smoothie', 'TinyG'];

export const COMMAND_SUPPORT: Record<CommandName, Supported> = {
  'gcode:load': ALL,
  'gcode:unload': ALL,
  'gcode:start': ALL,
  'gcode:stop': ALL,
  'gcode:pause': ALL,
  'gcode:resume': ALL,
  start: ALL,
  stop: ALL,
  pause: ALL,
  resume: ALL,
  'feeder:feed': ALL,
  'feeder:start': ALL,
  'feeder:stop': ALL,
  feedhold: ALL,
  cyclestart: ALL,
  statusreport: ['Grbl', 'Smoothie', 'TinyG'],
  homing: ALL,
  sleep: ALL,
  unlock: ALL,
  reset: ALL,
  jogCancel: ['Grbl', 'TinyG'],
  reconnect: ['Grbl'],
  'jog:start': ['Grbl'],
  'jog:heartbeat': ['Grbl'],
  'jog:cancel': ['Grbl'],
  feedOverride: ALL,
  spindleOverride: ALL,
  rapidOverride: ALL,
  'lasertest:on': ALL,
  'lasertest:off': ALL,
  'laser:on': ['Marlin'],
  'motor:enable': ['Marlin'],
  'motor:disable': ['Marlin'],
  'energizeMotors:on': ['TinyG'],
  'energizeMotors:off': ['TinyG'],
  gcode: ALL,
  'macro:run': ALL,
  'macro:load': ALL,
  'watchdir:load': ALL,
  'tool:change': ALL,
  'autolevel:start': ALL,
  'autolevel:stop': ALL,
  'autolevel:getProbeState': ALL,
  'autolevel:loadFromFile': ALL,
  'autolevel:saveToFile': ALL,
  'autolevel:applyProbeCompensation': ALL,
};

export const COMMAND_NAMES = Object.keys(COMMAND_SUPPORT) as CommandName[];
