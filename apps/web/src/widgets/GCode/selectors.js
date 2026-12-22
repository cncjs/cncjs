import get from 'lodash/get';
import {
  GRBL,
  MARLIN,
  SMOOTHIE,
  TINYG,
  IMPERIAL_UNITS,
  METRIC_UNITS
} from '../../constants';

const toUnits = (modalUnits) => ({
  G20: IMPERIAL_UNITS,
  G21: METRIC_UNITS
}[modalUnits]);

// Display units (G20/G21) of the connected controller. Grbl comes from the normalized
// modal state; the other controllers read the untouched payload of `controller:state`.
export const getDisplayUnits = (machine) => {
  if (machine.modal) {
    return machine.modal.units === 'in' ? IMPERIAL_UNITS : METRIC_UNITS;
  }
  const { type, raw } = machine.controller;
  let modalUnits;
  if (type === MARLIN) {
    modalUnits = get(raw, 'modal.units');
  } else if (type === SMOOTHIE) {
    modalUnits = get(raw, 'parserstate.modal.units');
  } else if (type === TINYG) {
    modalUnits = get(raw, 'sr.modal.units');
  } else if (type === GRBL) {
    modalUnits = get(raw, 'parserstate.modal.units');
  }
  return toUnits(modalUnits) || METRIC_UNITS;
};

// Job statistics of the `sender:status` payload (all zero while there is none).
export const getSenderStats = (machine) => {
  const sender = machine.sender || {};
  return {
    total: sender.total || 0,
    sent: sender.sent || 0,
    received: sender.received || 0,
    startTime: sender.startTime || 0,
    finishTime: sender.finishTime || 0,
    elapsedTime: sender.elapsedTime || 0,
    remainingTime: sender.remainingTime || 0
  };
};

export const mapMachineToProps = (machine) => ({
  units: getDisplayUnits(machine),
  ...getSenderStats(machine)
});
