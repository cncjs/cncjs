import mapValues from 'lodash/mapValues';
import { in2mm } from 'app/lib/units';
import {
  IMPERIAL_UNITS,
  METRIC_UNITS,
  GRBL,
  MARLIN,
  SMOOTHIE,
  TINYG
} from '../../constants';
import { getMachineUnits } from '../Probe/machineProps';

/**
 * Machine position in mm, or undefined if the controller did not report one yet.
 * Grbl comes normalized from the store, the other controllers are converted from their
 * untouched payload exactly like the widget did before.
 */
export const getMachinePosition = (machine) => {
  const { type, raw } = machine.controller;

  if (type === GRBL) {
    return machine.status ? machine.status.machinePosition : undefined;
  }

  if (!raw) {
    return undefined;
  }
  const units = getMachineUnits(machine) || METRIC_UNITS;

  if (type === MARLIN) {
    // Machine position is always reported in mm
    return { ...raw.pos };
  }

  if (type === SMOOTHIE) {
    // Machine position are reported in current units
    const { mpos } = { ...raw.status };
    return mapValues({ ...mpos }, (val) => {
      return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
    });
  }

  if (type === TINYG) {
    // Canonical machine position are always reported in millimeters with no offsets.
    const { mpos } = { ...raw.sr };
    return { ...mpos };
  }

  return undefined;
};

let lastInput = null;
let lastResult;

/** Selector for the Tool widget. The machine position is memoized on its inputs. */
export const mapMachineToToolProps = (machine) => {
  const { type, raw } = machine.controller;
  const input = (type === GRBL) ? machine.status : raw;
  if (!lastInput || lastInput.type !== type || lastInput.input !== input || lastInput.modal !== machine.modal) {
    lastInput = { type, input, modal: machine.modal };
    lastResult = getMachinePosition(machine);
  }
  return {
    port: machine.connection.port,
    isReady: !!(machine.connection.controllerType || type),
    controllerType: type,
    controllerState: (type === GRBL) ? null : raw,
    machineUnits: getMachineUnits(machine),
    machinePosition: lastResult
  };
};
