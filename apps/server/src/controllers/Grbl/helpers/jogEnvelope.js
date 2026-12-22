import _ from 'lodash';
import { jogRoom } from '@cncjs-next/shared/machine';

export const MM_PER_INCH = 25.4;
/** Axes with a `$13x` travel setting: `$130` x, `$131` y, `$132` z, `$133` a. */
export const ENVELOPE_AXES = ['x', 'y', 'z', 'a'];

export const settingOf = (ctrl, name) => {
  const value = Number.parseFloat(_.get(ctrl, ['runner', 'settings', 'settings', name]));
  return Number.isFinite(value) ? value : null;
};

/**
 * Machine position in mm (Grbl reports inches when $13=1), or null when unknown. Read from the runner:
 * `ctrl.state` is only refreshed by the 250 ms tick and a jog needs the newest status report.
 */
export const machinePositionMm = (ctrl, axis) => {
  const value = Number.parseFloat(_.get(ctrl, ['runner', 'state', 'status', 'mpos', axis]));
  if (!Number.isFinite(value)) {
    return null;
  }
  return settingOf(ctrl, '$13') > 0 ? value * MM_PER_INCH : value;
};

/** Grbl has an envelope when homing or soft limits are on; otherwise machine zero is arbitrary. */
export const envelopeDefined = (ctrl) => settingOf(ctrl, '$22') > 0 || settingOf(ctrl, '$20') > 0;

/** Room left in `direction` (mm) from `positionMm`, Infinity when the machine has no usable envelope. */
export const roomFrom = (ctrl, axis, direction, positionMm) => jogRoom({
  positionMm,
  travelMm: settingOf(ctrl, `$13${ENVELOPE_AXES.indexOf(axis)}`),
  envelopeDefined: envelopeDefined(ctrl),
}, direction);

/** Room left in `direction` (mm) from the current machine position. */
export const axisRoom = (ctrl, axis, direction) => roomFrom(ctrl, axis, direction, machinePositionMm(ctrl, axis));
