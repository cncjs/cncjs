import includes from 'lodash/includes';
import map from 'lodash/map';
import { MARLIN } from '../../constants';

const WCS_NUMBERS = {
  'G54': 1,
  'G55': 2,
  'G56': 3,
  'G57': 4,
  'G58': 5,
  'G59': 6
};

const gcode = (cmd, params) => {
  const s = map(params, (value, letter) => String(letter + value)).join(' ');
  return (s.length > 0) ? (cmd + ' ' + s) : cmd;
};

/**
 * @brief Tells whether a probe command moves toward the workpiece.
 * @param probeCommand - 'G38.2', 'G38.3', 'G38.4' or 'G38.5'
 * @return true for G38.2 and G38.3
 */
export const isTowardWorkpiece = (probeCommand) => includes(['G38.2', 'G38.3'], probeCommand);

/**
 * @brief Tells whether the probe moves in the positive direction of its axis.
 * @param probeCommand - the probe command
 * @param isDirectionReversed - true if the workpiece is in the positive direction from the probe
 * @return true for a move in the positive direction
 */
export const isPositiveProbeMove = (probeCommand, isDirectionReversed) => (
  isTowardWorkpiece(probeCommand) ? !!isDirectionReversed : !isDirectionReversed
);

/**
 * @brief Builds the G-code of the manual probe settings. Values are in the active units.
 * @param settings - controllerType, wcs: the controller type and active work coordinate system;
 *   probeAxis, probeCommand, useTLO, probeDepth, probeFeedrate, touchPlateHeight, retractionDistance;
 *   isDirectionReversed: true if the workpiece is in the positive direction from the probe
 * @return the lines
 */
export const buildProbeCommands = ({
  controllerType,
  wcs,
  probeAxis,
  probeCommand,
  isDirectionReversed,
  useTLO,
  probeDepth,
  probeFeedrate,
  touchPlateHeight,
  retractionDistance
}) => {
  // The depth, the plate and the retraction all point the other way when the workpiece does
  const direct = (value) => (isDirectionReversed ? -value : value);
  const probeDistance = isTowardWorkpiece(probeCommand) ? direct(-probeDepth) : direct(probeDepth);
  const plateOffset = direct(touchPlateHeight);

  const probeLines = [
    // Probe (use relative distance mode)
    gcode(`; ${probeAxis}-Probe`),
    gcode('G91'),
    gcode(probeCommand, {
      [probeAxis]: probeDistance,
      F: probeFeedrate
    }),
    // Use absolute distance mode
    gcode('G90')
  ];
  const retractLines = [
    // Retract from the touch plate (use relative distance mode)
    gcode('; Retract from the touch plate'),
    gcode('G91'),
    gcode('G0', {
      [probeAxis]: direct(retractionDistance)
    }),
    // Use absolute distance mode
    gcode('G90')
  ];

  if (useTLO) {
    const posname = `pos${probeAxis.toLowerCase()}`;
    const operator = isTowardWorkpiece(probeCommand) ? '-' : '+';
    const offset = (Number(plateOffset) < 0) ? `(${plateOffset})` : plateOffset;

    return [
      gcode('; Cancel tool length offset'),
      // Cancel tool length offset
      gcode('G49'),
      ...probeLines,

      // Dwell
      gcode('; A dwell time of one second'),
      gcode('G4 P1'),

      // Apply touch plate height with tool length offset
      gcode('; Set tool length offset'),
      gcode('G43.1', {
        [probeAxis]: `[${posname}${operator}${offset}]`
      }),
      ...retractLines
    ];
  }

  return [
    ...probeLines,

    // Set the WCS 0 offset
    gcode(`; Set the active WCS ${probeAxis}0`),
    // Marlin sets the work position with G92. Its G10 is a firmware retraction.
    (controllerType === MARLIN)
      ? gcode('G92', { [probeAxis]: plateOffset })
      : gcode('G10', { L: 20, P: WCS_NUMBERS[wcs] || 0, [probeAxis]: plateOffset }),
    ...retractLines
  ];
};
