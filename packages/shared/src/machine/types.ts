/**
 * Normalized machine state shared by every client (desktop, tablet, pendants).
 *
 * Rules:
 * - All positions are in millimetres, regardless of `$13` or `G20`.
 * - Raw controller payloads are kept untouched in `controller.raw` / `controller.settingsRaw`
 *   so non-Grbl code paths keep working. Normalized fields are `null` for those controllers.
 */

export type ControllerType = 'Grbl' | 'Marlin' | 'Smoothie' | 'TinyG' | (string & {});

export type GrblActiveState =
  | 'Idle'
  | 'Run'
  | 'Hold'
  | 'Door'
  | 'Home'
  | 'Sleep'
  | 'Alarm'
  | 'Check'
  | 'Jog';

/** Grbl active state, or any other string a future controller reports. */
export type ActiveState = GrblActiveState | (string & {});

export type WorkflowState = 'idle' | 'running' | 'paused';

export type AxisName = 'x' | 'y' | 'z' | 'a' | 'b' | 'c';

/** Position in mm. x/y/z are always present; a/b/c only when the controller reports them. */
export interface Position {
  x: number;
  y: number;
  z: number;
  a?: number;
  b?: number;
  c?: number;
}

export interface Overrides {
  /** Feed override in percent (10..200). */
  feed: number;
  /** Rapid override in percent (25, 50 or 100). */
  rapid: number;
  /** Spindle override in percent (10..200). */
  spindle: number;
}

export interface Connection {
  isOpen: boolean;
  port: string;
  baudrate: number | null;
  controllerType: ControllerType;
}

export interface Workflow {
  state: WorkflowState;
}

export interface ControllerInfo {
  type: ControllerType;
  /** Untouched `controller:state` payload (second argument of the event). */
  raw: unknown;
  /** Untouched `controller:settings` payload (second argument of the event). */
  settingsRaw: unknown;
}

export interface BufferStatus {
  planner: number | null;
  rx: number | null;
}

export interface MachineStatus {
  activeState: ActiveState;
  /** Grbl sub-state: Hold:0/1, Door:0..3, otherwise 0. */
  subState: number;
  machinePosition: Position;
  workPosition: Position;
  /** WPos = MPos - WCO. Cached because Grbl only reports it every N status reports. */
  workCoordinateOffset: Position;
  /** Current feed rate in mm/min. */
  feedrate: number;
  spindleSpeed: number;
  /** null when the controller did not report overrides yet. */
  overrides: Overrides | null;
  buffer: BufferStatus | null;
  /** Active input pins, e.g. ['X', 'P'] (limit X, probe). */
  pins: string[];
  /** Active accessories, e.g. ['S', 'F', 'M'] (spindle CW, flood, mist). */
  accessories: string[];
  /** Line number of the running program (`Ln:`), if reported. */
  line: number | null;
}

export type UnitSystem = 'mm' | 'in';

export interface Modal {
  /** G0, G1, G2, G3, G38.2, G80 ... */
  motion: string;
  /** G54..G59 */
  wcs: string;
  /** G17, G18, G19 */
  plane: string;
  /** Parser units (G21/G20). Positions in the store are mm either way. */
  units: UnitSystem;
  /** G90 / G91 */
  distance: string;
  /** G93 / G94 */
  feedrateMode: string;
  /** M3, M4, M5 */
  spindle: string;
  /** Active coolant words: [], ['M7'], ['M8'] or ['M7', 'M8'] */
  coolant: string[];
  /** M0, M1, M2, M30 */
  program: string;
  tool: number;
}

export interface MachineSettings {
  /** `$13=1`: Grbl reports positions in inches. Already applied by the normalizer. */
  reportInches: boolean;
  /** `$22` */
  homingEnabled: boolean;
  /** `$20` */
  softLimits: boolean;
  /** `$32` */
  laserMode: boolean;
  /** `$130..$132`, mm. null for axes the controller did not report. */
  maxTravel: { x: number | null; y: number | null; z: number | null };
  /** All `$n=value` pairs as sent by the controller. */
  raw: Record<string, string>;
}

/** Payload of the `sender:status` event (server `Sender#toJSON`). */
export interface SenderStatus {
  sp: string;
  hold: boolean;
  holdReason: unknown;
  name: string;
  context: Record<string, unknown>;
  size: number;
  total: number;
  sent: number;
  received: number;
  startTime: number;
  finishTime: number;
  elapsedTime: number;
  remainingTime: number;
}

/** Payload of the `feeder:status` event (server `Feeder#toJSON`). */
export interface FeederStatus {
  hold: boolean;
  holdReason: unknown;
  queue: number;
  pending: boolean;
  changed: boolean;
}

/**
 * Controller health (server watchdog, `controller:health`). `responding: false` means the port is open but
 * the controller sends no status report or a serial write does not complete: the machine can neither be
 * seen nor stopped, so every client shows it and offers a reconnect.
 */
export interface ControllerHealth {
  responding: boolean;
  reason: 'no-status' | 'write-stall' | null;
  /** Epoch ms of the first failed check, null while responding. */
  since: number | null;
}

export interface MachineState {
  connection: Connection;
  workflow: Workflow;
  controller: ControllerInfo;
  /** Normalized status; Grbl only for now. */
  status: MachineStatus | null;
  /** Normalized parser state; Grbl only for now. */
  modal: Modal | null;
  /** Normalized settings; Grbl only for now. */
  settings: MachineSettings | null;
  sender: SenderStatus | null;
  feeder: FeederStatus | null;
  health: ControllerHealth;
}

/** Socket events the reducer understands. */
export interface MachineEventMap {
  'serialport:open': [options: { port: string; baudrate?: number; controllerType?: ControllerType }];
  'serialport:close': [options?: unknown];
  'controller:state': [type: ControllerType, state: unknown];
  'controller:settings': [type: ControllerType, settings: unknown];
  'workflow:state': [state: WorkflowState];
  'sender:status': [status: SenderStatus];
  'feeder:status': [status: FeederStatus];
  'controller:health': [health: ControllerHealth];
}

export type MachineEventName = keyof MachineEventMap;

export const MACHINE_EVENT_NAMES: readonly MachineEventName[] = [
  'serialport:open',
  'serialport:close',
  'controller:state',
  'controller:settings',
  'workflow:state',
  'sender:status',
  'feeder:status',
  'controller:health',
];
