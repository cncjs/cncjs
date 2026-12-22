import get from 'lodash/get';
import includes from 'lodash/includes';
import mapValues from 'lodash/mapValues';
import {
  IMPERIAL_UNITS,
  METRIC_UNITS,
  GRBL,
  GRBL_ACTIVE_STATE_IDLE,
  GRBL_ACTIVE_STATE_RUN,
  MARLIN,
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_IDLE,
  SMOOTHIE_ACTIVE_STATE_RUN,
  TINYG,
  TINYG_MACHINE_STATE_READY,
  TINYG_MACHINE_STATE_STOP,
  TINYG_MACHINE_STATE_END,
  TINYG_MACHINE_STATE_RUN,
  WORKFLOW_STATE_RUNNING
} from '../../constants';
import { in2mm } from '../../lib/units';

const DEFAULT_WCS = 'G54';

const UNITS_BY_GCODE = {
  G20: IMPERIAL_UNITS,
  G21: METRIC_UNITS
};

const unitsFromGcode = code => UNITS_BY_GCODE[code] || null;

// Picks the position/units/state slices the widget needs out of the controller's untouched payload
// (Marlin, Smoothie, TinyG). Grbl is read from the normalized store fields instead.
const pickRaw = (type, raw) => {
  if (type === MARLIN) {
    const pos = get(raw, 'pos') || null;
    return {
      machinePosition: pos,
      workPosition: pos,
      reportedUnits: unitsFromGcode(get(raw, 'modal.units')),
      wcs: get(raw, 'modal.wcs'),
      activeState: '',
      machineState: undefined
    };
  }
  if (type === SMOOTHIE) {
    return {
      machinePosition: get(raw, 'status.mpos') || null,
      workPosition: get(raw, 'status.wpos') || null,
      reportedUnits: unitsFromGcode(get(raw, 'parserstate.modal.units')),
      wcs: get(raw, 'parserstate.modal.wcs'),
      activeState: get(raw, 'status.activeState') || '',
      machineState: undefined
    };
  }
  if (type === TINYG) {
    return {
      machinePosition: get(raw, 'sr.mpos') || null,
      workPosition: get(raw, 'sr.wpos') || null,
      reportedUnits: unitsFromGcode(get(raw, 'sr.modal.units')),
      wcs: get(raw, 'sr.modal.wcs'),
      activeState: '',
      machineState: get(raw, 'sr.machineState')
    };
  }
  return null;
};

/**
 * mapStateToProps for `connectMachine`. Returns primitives and store sub-objects only, so the
 * widget re-renders when something it shows changes (not on every sender/feeder update).
 *
 * `machinePosition` / `workPosition` are *as reported* by the controller; run them through
 * `resolvePositions` to get millimeters. For Grbl they already are millimeters.
 */
export const mapMachineToAxesProps = (machine) => {
  const { connection, workflow, controller, status, modal } = machine;
  const type = controller.type;
  const base = {
    port: connection.isOpen ? connection.port : '',
    controllerType: type,
    workflowState: workflow.state
  };

  if (type === GRBL) {
    return {
      ...base,
      machinePosition: status ? status.machinePosition : null,
      workPosition: status ? status.workPosition : null,
      reportedUnits: modal ? modal.units : null,
      wcs: (modal && modal.wcs) || DEFAULT_WCS,
      activeState: status ? status.activeState : '',
      machineState: undefined
    };
  }

  const picked = pickRaw(type, controller.raw);
  if (!picked) {
    return {
      ...base,
      machinePosition: null,
      workPosition: null,
      reportedUnits: null,
      wcs: DEFAULT_WCS,
      activeState: '',
      machineState: undefined
    };
  }
  return { ...base, ...picked, wcs: picked.wcs || DEFAULT_WCS };
};

/**
 * Converts the reported positions to millimeters, exactly like the per-controller code did before.
 * Grbl (normalized store), Marlin: mm already. Smoothie: reported in the parser units.
 * TinyG: machine position is always mm, work position is in the parser units.
 */
export const resolvePositions = (type, units, machinePosition, workPosition) => {
  const toMM = pos => (pos ? mapValues(pos, val => in2mm(val)) : pos);
  const imperial = (units === IMPERIAL_UNITS);

  if (type === SMOOTHIE && imperial) {
    return { machinePosition: toMM(machinePosition), workPosition: toMM(workPosition) };
  }
  if (type === TINYG && imperial) {
    return { machinePosition, workPosition: toMM(workPosition) };
  }
  return { machinePosition, workPosition };
};

/**
 * Whether motion buttons are clickable: port open, no job running, a supported controller and a
 * state in which jogging is allowed.
 */
export const canClick = ({ port, workflowState, controllerType, activeState, machineState }) => {
  if (!port) {
    return false;
  }
  if (workflowState === WORKFLOW_STATE_RUNNING) {
    return false;
  }
  if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
    return false;
  }
  if (controllerType === GRBL) {
    return includes([GRBL_ACTIVE_STATE_IDLE, GRBL_ACTIVE_STATE_RUN], activeState);
  }
  if (controllerType === SMOOTHIE) {
    return includes([SMOOTHIE_ACTIVE_STATE_IDLE, SMOOTHIE_ACTIVE_STATE_RUN], activeState);
  }
  if (controllerType === TINYG) {
    return includes([
      TINYG_MACHINE_STATE_READY,
      TINYG_MACHINE_STATE_STOP,
      TINYG_MACHINE_STATE_END,
      TINYG_MACHINE_STATE_RUN
    ], machineState);
  }
  return true; // Marlin
};
