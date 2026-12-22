import get from 'lodash/get';
import {
  IMPERIAL_UNITS,
  METRIC_UNITS,
  GRBL,
  MARLIN,
  SMOOTHIE,
  TINYG
} from '../../constants';

const UNITS_BY_MODE = {
  'G20': IMPERIAL_UNITS,
  'G21': METRIC_UNITS
};

/**
 * Parser units (G20/G21) of the connected machine, or null if they are not known yet.
 * Grbl uses the normalized modal state, other controllers their untouched payload.
 */
export const getMachineUnits = (machine) => {
  const { type, raw } = machine.controller;
  let mode;
  if (type === GRBL) {
    if (!machine.modal) {
      return null;
    }
    return (machine.modal.units === 'in') ? IMPERIAL_UNITS : METRIC_UNITS;
  }
  if (type === MARLIN) {
    mode = get(raw, 'modal.units');
  } else if (type === SMOOTHIE) {
    mode = get(raw, 'parserstate.modal.units');
  } else if (type === TINYG) {
    mode = get(raw, 'sr.modal.units');
  }
  return UNITS_BY_MODE[mode] || null;
};

/** Active work coordinate system (G54..G59) or null if unknown. */
export const getMachineWcs = (machine) => {
  const { type, raw } = machine.controller;
  if (type === GRBL) {
    return get(machine.modal, 'wcs') || null;
  }
  if (type === MARLIN) {
    return get(raw, 'modal.wcs') || null;
  }
  if (type === SMOOTHIE) {
    return get(raw, 'parserstate.modal.wcs') || null;
  }
  if (type === TINYG) {
    return get(raw, 'sr.modal.wcs') || null;
  }
  return null;
};

/**
 * Selector shared by the Probe and Autolevel widgets (and partly Tool). The result is
 * shallow-comparable: `controllerState` is only set for non-Grbl controllers (their
 * untouched payload); for Grbl everything needed is mapped to primitives.
 */
export const mapMachineToProps = (machine) => {
  const { type, raw } = machine.controller;
  return {
    port: machine.connection.port,
    controllerType: type,
    controllerState: (type === GRBL) ? null : raw,
    workflowState: machine.workflow.state,
    grblActiveState: (type === GRBL && machine.status) ? machine.status.activeState : undefined,
    machineUnits: getMachineUnits(machine),
    machineWcs: getMachineWcs(machine)
  };
};
