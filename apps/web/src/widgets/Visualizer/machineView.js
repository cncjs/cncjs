import mapValues from 'lodash/mapValues';
import { rapidRatesFromSettings } from 'app/lib/gcode-sim/simulation';
import { in2mm } from 'app/lib/units';
import {
  IMPERIAL_UNITS,
  METRIC_UNITS,
  GRBL,
  MARLIN,
  SMOOTHIE,
  TINYG
} from '../../constants';
import {
  NOTIFICATION_PROGRAM_ERROR,
  NOTIFICATION_M0_PROGRAM_PAUSE,
  NOTIFICATION_M1_PROGRAM_PAUSE,
  NOTIFICATION_M2_PROGRAM_END,
  NOTIFICATION_M30_PROGRAM_END,
  NOTIFICATION_M6_TOOL_CHANGE,
  NOTIFICATION_M109_SET_EXTRUDER_TEMPERATURE,
  NOTIFICATION_M190_SET_HEATED_BED_TEMPERATURE
} from './constants';

const ZERO_POSITION = Object.freeze({ x: '0.000', y: '0.000', z: '0.000' });

const unitsFromModal = (modal) => ({
  G20: IMPERIAL_UNITS,
  G21: METRIC_UNITS
}[modal && modal.units] || null);

/**
 * mapStateToProps for `connectMachine`: the slice of the machine store the Visualizer needs.
 * Grbl is read from the normalized fields (mm), the other controllers from the raw payloads.
 */
export const mapMachineToProps = (machine) => {
  const { connection, workflow, controller, status, modal, sender, settings } = machine;
  // $110..$112 feed the rapid time of the G-code simulation (primitives, so the props stay shallow-equal)
  const rapid = rapidRatesFromSettings(settings ? settings.raw : null);
  return {
    port: connection.isOpen ? connection.port : '',
    controllerType: controller.type,
    status,
    modal,
    raw: controller.raw,
    workflowState: workflow.state,
    sender,
    rapidX: rapid ? rapid.x : null,
    rapidY: rapid ? rapid.y : null,
    rapidZ: rapid ? rapid.z : null
  };
};

/** The `controller.state` object the toolbars inspect (`status.activeState` / `sr.machineState`). */
export const getControllerState = ({ controllerType, status, raw }) => {
  if (controllerType === GRBL) {
    return status ? { status: { activeState: status.activeState } } : null;
  }
  return raw || null;
};

/** G-code parser units reported by the controller, or `null` when it does not tell. */
export const getReportedUnits = ({ controllerType, modal, raw }) => {
  switch (controllerType) {
  case GRBL:
    // Normalized modal.units is already 'mm' | 'in' (same values as METRIC_UNITS / IMPERIAL_UNITS)
    return modal ? { mm: METRIC_UNITS, in: IMPERIAL_UNITS }[modal.units] || null : null;
  case MARLIN:
    return unitsFromModal(raw && raw.modal);
  case SMOOTHIE:
    return unitsFromModal(raw && raw.parserstate && raw.parserstate.modal);
  case TINYG:
    return unitsFromModal(raw && raw.sr && raw.sr.modal);
  default:
    return null;
  }
};

/**
 * Machine and work position in mm, as the 3D tool pointer needs them.
 * `units` is the effective display unit (reported units, else the last known).
 */
export const getPositions = ({ controllerType, status, raw }, units) => {
  const toMM = (val) => (units === IMPERIAL_UNITS ? in2mm(val) : val);
  const fill = (pos) => ({ ...ZERO_POSITION, ...pos });

  if (controllerType === GRBL) {
    if (!status) {
      return { machinePosition: ZERO_POSITION, workPosition: ZERO_POSITION };
    }
    // The store already holds mm.
    return { machinePosition: status.machinePosition, workPosition: status.workPosition };
  }
  if (!raw) {
    return { machinePosition: ZERO_POSITION, workPosition: ZERO_POSITION };
  }
  if (controllerType === MARLIN) {
    const pos = mapValues(fill(raw.pos), toMM);
    return { machinePosition: pos, workPosition: pos };
  }
  if (controllerType === SMOOTHIE) {
    const { mpos, wpos } = (raw.status || {});
    return {
      machinePosition: mapValues(fill(mpos), toMM),
      workPosition: mapValues(fill(wpos), toMM)
    };
  }
  if (controllerType === TINYG) {
    const { mpos, wpos } = (raw.sr || {});
    return {
      // Canonical machine position is always reported in mm
      machinePosition: fill(mpos),
      workPosition: mapValues(fill(wpos), toMM)
    };
  }
  return { machinePosition: ZERO_POSITION, workPosition: ZERO_POSITION };
};

/** Maps the `sender:status` payload to the G-code progress fields and the hold notification. */
export const getSenderView = (sender) => {
  const { hold, holdReason, name, size, total, sent, received } = sender;
  const notification = { type: '', data: '' };

  if (hold) {
    const { err, data, msg } = { ...holdReason };
    const type = err ? NOTIFICATION_PROGRAM_ERROR : {
      M0: NOTIFICATION_M0_PROGRAM_PAUSE,
      M1: NOTIFICATION_M1_PROGRAM_PAUSE,
      M2: NOTIFICATION_M2_PROGRAM_END,
      M30: NOTIFICATION_M30_PROGRAM_END,
      M6: NOTIFICATION_M6_TOOL_CHANGE,
      M109: NOTIFICATION_M109_SET_EXTRUDER_TEMPERATURE,
      M190: NOTIFICATION_M190_SET_HEATED_BED_TEMPERATURE
    }[data];
    if (type) {
      notification.type = type;
      notification.data = msg;
    }
  }

  return { gcode: { name, size, total, sent, received }, notification };
};
