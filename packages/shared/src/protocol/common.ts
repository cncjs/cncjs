import type {
  AxisName,
  ControllerType,
  FeederStatus,
  SenderStatus,
  WorkflowState,
} from '../machine';

export type { AxisName, ControllerType, FeederStatus, SenderStatus, WorkflowState };

/** Controller types accepted by `open`. `TinyG2` is a deprecated server-side alias of `TinyG`. */
export type OpenControllerType = 'Grbl' | 'Marlin' | 'Smoothie' | 'TinyG' | 'TinyG2';

/**
 * Codes the server itself chooses. `ProtocolError.code` may also carry the code of an underlying error
 * (`ENOENT`, `EACCES`, `EINVALIDNAME`, `ENOTCONFIGURED`, ...), so it is not limited to this list.
 *
 * - EINVAL      the request is malformed (e.g. an empty port name)
 * - ENOPORT     the port is not open / not known (`command`, `write`, `close`, `session:resume`)
 * - EBUSY       the port is being opened
 * - ENOTSUP     the requested controller type is not loaded
 * - ERR_OPEN    the serial port could not be opened (default code of a failed `open`)
 * - EPORTLOCKED the serial port is held by another program (lock refused); a refinement of ERR_OPEN
 * - ERR_TASK    a system command (event trigger, command run) failed to start
 * - ERR_UNKNOWN an error that carried no code
 * - ENOCMD, EOPEN, EIO, EPERM  reserved
 */
export const ERROR_CODES = [
  'EINVAL', 'ENOCMD', 'ENOPORT', 'EBUSY', 'EOPEN', 'ENOTSUP', 'EIO', 'EPERM',
  'ERR_OPEN', 'EPORTLOCKED', 'ERR_TASK', 'ERR_UNKNOWN',
] as const;
export type ErrorCode = typeof ERROR_CODES[number];

/**
 * A serializable error. An `Error` object would arrive as `{}`, so the server converts every error that
 * leaves it (acknowledgements, `serialport:error`, `task:error`, `protocol:error`) to this shape.
 */
export interface ProtocolError {
  code: ErrorCode | (string & {});
  message: string;
}

/**
 * Node-style callback. The error is a `ProtocolError` for every command and request of the current server;
 * older servers may still send an Error as `{}` or a string, so a client that must handle both checks
 * truthiness first and reads `code`/`message` only when present.
 */
export type Ack<T = void> = (err?: ProtocolError | unknown, result?: T) => void;

/** Free-form context travelling with G-code (`{xmin, ..., source}`); also used for macro variables. */
export type Context = Record<string, unknown>;

export interface WriteContext extends Context {
  source?: 'client' | 'feeder' | 'server' | 'sender';
}

export interface OpenOptions {
  controllerType?: OpenControllerType;
  baudrate?: number;
  rtscts?: boolean;
  pin?: { dtr?: boolean; rts?: boolean };
}

export interface PortInfo {
  port: string;
  manufacturer?: string;
  inuse: boolean;
}

export interface StartupPayload {
  /** Server-wide extensions (`session:resume`). Absent on servers that predate them. */
  capabilities?: Capability[];
  loadedControllers: ControllerType[];
  baudrates: number[];
  /** User-defined ports from the config: `{path, manufacturer?, ...}`. */
  ports: Array<{ path: string; manufacturer?: string; [k: string]: unknown }>;
}

/** Capability flags a server may announce on `serialport:open`. Grbl sends `machine:state` and `jog:start`. */
export type Capability = 'machine:state' | 'jog:start' | 'session:resume';

export interface SerialPortOpenPayload {
  port: string;
  baudrate: number;
  controllerType: ControllerType;
  inuse: true;
  /** Absent means "no extensions" (Marlin/Smoothie/TinyG, legacy servers). */
  capabilities?: Capability[];
}

export interface HoldReason {
  data?: string;
  msg?: string;
  err?: boolean;
}

export interface AutolevelProbePosition {
  x: number;
  y: number;
  z: number;
}

export interface AutolevelUpdatePayload {
  current: number;
  total: number;
  probedPos: AutolevelProbePosition;
  minZ: number;
  maxZ: number;
  maxDeviation: number;
}

export interface AutolevelStartParams {
  mode: 'full' | 'test';
  startX?: number; endX?: number; stepX?: number;
  startY?: number; endY?: number; stepY?: number;
  clearanceZ?: number;
  startZ?: number;
  endZ?: number;
  feedrate?: number;
  scanDirection?: 'x' | 'y';
  scanPattern?: 'raster' | 'serpentine' | (string & {});
}

export interface ProbeState {
  state: unknown;
}
