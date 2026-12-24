import {
  IMPERIAL_UNITS,
} from '../../controllers/constants';
import { GRBL } from '../../controllers/Grbl/constants';
import { MARLIN } from '../../controllers/Marlin/constants';
import { SMOOTHIE } from '../../controllers/Smoothie/constants';
import { TINYG } from '../../controllers/TinyG/constants';
import { mm2in } from '../../controllers/utils/units';
import {
  STEP_MOVE_BY,
  STEP_MOVE_TO,
  STEP_MOVE_TO_MIDDLE,
  STEP_PAUSE,
  STEP_PROBE,
  STEP_SET_WORK_POSITION,
} from './operations';

// The P word of G10 for each work coordinate system. G59.1 to G59.3 exist on Smoothie only.
const WCS_NUMBERS = {
  'G54': 1,
  'G55': 2,
  'G56': 3,
  'G57': 4,
  'G58': 5,
  'G59': 6,
  'G59.1': 7,
  'G59.2': 8,
  'G59.3': 9,
};

/**
 * @brief Turns the steps of a probe operation into G-code for a controller.
 *
 * Every line has at most one G word, because Marlin runs only the first one. Lengths are written in
 * the active units, so the sequence does not change the units. Marlin is the exception: it reports
 * positions in mm in any case, so the sequence runs in mm and changes the units back at the end.
 *
 * @param steps - the steps from planProbeOperation()
 * @param machine - controllerType: the controller type, e.g. 'Grbl';
 *   units: the active units (IMPERIAL_UNITS or METRIC_UNITS);
 *   distanceMode: the active distance mode, 'G90' or 'G91';
 *   wcs: the active work coordinate system, e.g. 'G54'
 * @param targetWcs - the work coordinate system to set; the active one if omitted. Only Grbl can set
 *   another one than the active one.
 * @return { lines, stepIndexes }: stepIndexes[i] is the index of the step that lines[i] belongs to, or -1.
 *   Throws an Error with a message for the client if the work coordinate system cannot be set
 */
export const createProbeGcode = (steps, { controllerType, units, distanceMode, wcs }, targetWcs = wcs) => {
  if (controllerType !== MARLIN && !WCS_NUMBERS[targetWcs]) {
    throw new Error(`Unknown work coordinate system: ${targetWcs}`);
  }
  if (controllerType !== GRBL && targetWcs !== wcs) {
    throw new Error(`Only the active work coordinate system (${wcs}) can be set`);
  }

  const needsMetricUnits = (controllerType === MARLIN) && (units === IMPERIAL_UNITS);
  const isImperial = (units === IMPERIAL_UNITS) && !needsMetricUnits;
  const decimals = isImperial ? 4 : 3;
  const format = (value) => String(Number((isImperial ? mm2in(value) : value).toFixed(decimals)));
  const createDwellLine = (seconds) => (
    [MARLIN, SMOOTHIE].includes(controllerType) ? `G4 S${seconds}` : `G4 P${seconds}`
  );

  const lines = [];
  const stepIndexes = [];
  let activeDistanceMode = null;

  const addLine = (line, stepIndex = -1) => {
    lines.push(line);
    stepIndexes.push(stepIndex);
  };

  const addMove = (mode, line, stepIndex) => {
    if (mode !== activeDistanceMode) {
      addLine(mode, stepIndex);
      activeDistanceMode = mode;
    }
    addLine(line, stepIndex);
  };

  const addStepLines = {
    [STEP_PROBE]: ({ axis, distance, feedrate, contact }, index) => {
      addMove('G91', `G38.2 ${axis}${format(distance)} F${format(feedrate)}`, index);
      if (controllerType === TINYG) {
        // TinyG answers a probe move before it has finished. It reads the next line only afterwards, so
        // the answer to a dwell shows that the probe move is over and its result is known.
        addLine('G4 P0.1', index);
      }
      if (contact) {
        // The controllers set probedx, probedy and probedz to the last probe result
        addLine(`%_${contact}=probed${axis.toLowerCase()}`, index);
      }
    },
    [STEP_MOVE_BY]: ({ axis, distance, feedrate }, index) => {
      addMove('G91', `G1 ${axis}${format(distance)} F${format(feedrate)}`, index);
    },
    [STEP_MOVE_TO]: ({ axis, contact, offset, feedrate }, index) => {
      const sum = `_${contact} ${(offset < 0) ? '-' : '+'} ${format(Math.abs(offset))}`;
      addMove('G90', `G1 ${axis}[(${sum}).toFixed(${decimals})] F${format(feedrate)}`, index);
    },
    [STEP_MOVE_TO_MIDDLE]: ({ axis, contacts: [first, second], feedrate }, index) => {
      addMove('G90', `G1 ${axis}[((_${first} + _${second}) / 2).toFixed(${decimals})] F${format(feedrate)}`, index);
    },
    [STEP_PAUSE]: ({ duration }, index) => {
      addLine(createDwellLine(duration), index);
    },
    [STEP_SET_WORK_POSITION]: ({ positions }, index) => {
      const words = positions.map(({ axis, value }) => `${axis}${format(value)}`).join(' ');
      addLine((controllerType === MARLIN) ? `G92 ${words}` : `G10 L20 P${WCS_NUMBERS[targetWcs]} ${words}`, index);
    },
  };

  if (needsMetricUnits) {
    addLine('G21');
  }
  steps.forEach((step, index) => {
    addStepLines[step.type](step, index);
  });
  if (needsMetricUnits) {
    addLine('G20');
  }
  addLine((distanceMode === 'G91') ? 'G91' : 'G90');

  return { lines, stepIndexes };
};
