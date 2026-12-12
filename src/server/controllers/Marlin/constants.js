// Marlin
export const MARLIN = 'Marlin';

export const QUERY_TYPE_POSITION = 'position';
export const QUERY_TYPE_TEMPERATURE = 'temperature';

// Commands a client may send while a program runs or is paused: job controls and reset (M112).
// Marlin has no realtime commands, so a write carries nothing then. Overrides (M220, M221) and
// queries are lines and are not listed.
export const MARLIN_COMMANDS_DURING_JOB = [
  'gcode:stop',
  'stop',
  'gcode:pause',
  'pause',
  'gcode:resume',
  'resume',
  'feedhold',
  'cyclestart',
  'reset',
  'feeder:start',
  'feeder:stop',
];
