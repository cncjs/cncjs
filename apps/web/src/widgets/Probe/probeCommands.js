import includes from 'lodash/includes';
import map from 'lodash/map';

const gcode = (cmd, params) => {
  const s = map(params, (value, letter) => String(letter + value)).join(' ');
  return (s.length > 0) ? (cmd + ' ' + s) : cmd;
};

/**
 * Builds the G-code lines of the probe widget. Values are in the units of the active
 * parser mode (G20/G21); no unit conversion happens here.
 */
export const buildProbeCommands = ({
  probeAxis,
  probeCommand,
  useTLO,
  probeDepth,
  probeFeedrate,
  touchPlateHeight,
  retractionDistance,
  wcs
}) => {
  const mapWCSToP = (wcs) => ({
    'G54': 1,
    'G55': 2,
    'G56': 3,
    'G57': 4,
    'G58': 5,
    'G59': 6
  }[wcs] || 0);
  const towardWorkpiece = includes(['G38.2', 'G38.3'], probeCommand);
  const posname = `pos${probeAxis.toLowerCase()}`;
  const tloProbeCommands = [
    gcode('; Cancel tool length offset'),
    // Cancel tool length offset
    gcode('G49'),

    // Probe (use relative distance mode)
    gcode(`; ${probeAxis}-Probe`),
    gcode('G91'),
    gcode(probeCommand, {
      [probeAxis]: towardWorkpiece ? -probeDepth : probeDepth,
      F: probeFeedrate
    }),
    // Use absolute distance mode
    gcode('G90'),

    // Dwell
    gcode('; A dwell time of one second'),
    gcode('G4 P1'),

    // Apply touch plate height with tool length offset
    gcode('; Set tool length offset'),
    gcode('G43.1', {
      [probeAxis]: towardWorkpiece ? `[${posname}-${touchPlateHeight}]` : `[${posname}+${touchPlateHeight}]`
    }),

    // Retract from the touch plate (use relative distance mode)
    gcode('; Retract from the touch plate'),
    gcode('G91'),
    gcode('G0', {
      [probeAxis]: retractionDistance
    }),
    // Use asolute distance mode
    gcode('G90')
  ];
  const wcsProbeCommands = [
    // Probe (use relative distance mode)
    gcode(`; ${probeAxis}-Probe`),
    gcode('G91'),
    gcode(probeCommand, {
      [probeAxis]: towardWorkpiece ? -probeDepth : probeDepth,
      F: probeFeedrate
    }),
    // Use absolute distance mode
    gcode('G90'),

    // Set the WCS 0 offset
    gcode(`; Set the active WCS ${probeAxis}0`),
    gcode('G10', {
      L: 20,
      P: mapWCSToP(wcs),
      [probeAxis]: touchPlateHeight
    }),

    // Retract from the touch plate (use relative distance mode)
    gcode('; Retract from the touch plate'),
    gcode('G91'),
    gcode('G0', {
      [probeAxis]: retractionDistance
    }),
    // Use absolute distance mode
    gcode('G90')
  ];

  return useTLO ? tloProbeCommands : wcsProbeCommands;
};

export default buildProbeCommands;
