import { reuse } from './equal';
import {
  normalizeGrblSettings,
  normalizeGrblState,
  type GrblRawSettings,
  type GrblRawState,
} from './grbl';
import type {
  ControllerType,
  MachineEventMap,
  MachineEventName,
  MachineState,
} from './types';

const GRBL = 'Grbl';

export const createInitialMachineState = (): MachineState => ({
  connection: { isOpen: false, port: '', baudrate: null, controllerType: '' },
  workflow: { state: 'idle' },
  controller: { type: '', raw: null, settingsRaw: null },
  status: null,
  modal: null,
  settings: null,
  sender: null,
  feeder: null,
  health: { responding: true, reason: null, since: null },
});

/** Re-derives the normalized fields from the raw payloads (Grbl only; others are cleared). */
const renormalize = (state: MachineState): MachineState => {
  const { type, raw, settingsRaw } = state.controller;
  if (type !== GRBL) {
    return { ...state, status: null, modal: null, settings: null };
  }
  const settings = settingsRaw
    ? reuse(state.settings, normalizeGrblSettings(settingsRaw as GrblRawSettings))
    : state.settings;
  if (!raw) {
    return { ...state, settings };
  }
  const { status, modal } = normalizeGrblState(raw as GrblRawState, settings, state);
  return { ...state, status, modal, settings };
};

const setController = (
  state: MachineState,
  type: ControllerType,
  patch: Partial<MachineState['controller']>,
): MachineState => {
  // Switching controller type invalidates everything derived from the previous one.
  const base: MachineState = type === state.controller.type
    ? state
    : { ...state, controller: { type, raw: null, settingsRaw: null }, status: null, modal: null, settings: null };
  return renormalize({ ...base, controller: { ...base.controller, type, ...patch } });
};

/**
 * Pure reducer: applies one socket event to the machine state.
 * Returns the same `state` reference when the event changes nothing.
 */
export const reduceMachineEvent = <E extends MachineEventName>(
  state: MachineState,
  eventName: E,
  ...args: MachineEventMap[E]
): MachineState => {
  const [a, b] = args as unknown[];
  switch (eventName as MachineEventName) {
  case 'serialport:open': {
    const { port = '', baudrate = null, controllerType = '' } = (a ?? {}) as {
      port?: string; baudrate?: number | null; controllerType?: ControllerType;
    };
    return {
      ...state,
      connection: reuse(state.connection, { isOpen: true, port, baudrate, controllerType }),
    };
  }
  case 'serialport:close':
    return createInitialMachineState();
  case 'controller:state':
    return setController(state, a as ControllerType, { raw: b });
  case 'controller:settings':
    return setController(state, a as ControllerType, { settingsRaw: b });
  case 'workflow:state':
    return state.workflow.state === a ? state : { ...state, workflow: { state: a as MachineState['workflow']['state'] } };
  case 'sender:status': {
    const sender = reuse(state.sender, a as MachineState['sender']);
    return sender === state.sender ? state : { ...state, sender };
  }
  case 'feeder:status': {
    const feeder = reuse(state.feeder, a as MachineState['feeder']);
    return feeder === state.feeder ? state : { ...state, feeder };
  }
  case 'controller:health': {
    const health = reuse(state.health, a as MachineState['health']);
    return health === state.health ? state : { ...state, health };
  }
  default:
    return state;
  }
};
