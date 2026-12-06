import { WORKFLOW_STATE_PAUSED } from '../../lib/Workflow';

/**
 * Client commands that cannot splice G-code into a paused program. They are
 * workflow controls, realtime overrides, or load/query operations that do not
 * send line commands to the controller. Every other client command is refused
 * while a paused program is still pending in the controller.
 */
export const CLIENT_COMMANDS_ALLOWED_WHILE_PAUSED = [
  // Workflow
  'gcode:load',
  'gcode:unload',
  'gcode:pause',
  'gcode:resume',
  'gcode:stop',
  'pause', // deprecated alias of gcode:pause
  'resume', // deprecated alias of gcode:resume
  'stop', // deprecated alias of gcode:stop
  'macro:load',
  'watchdir:load',

  // Feeder hold/continue (M0/M1/M6 prompts raised by the feeder)
  'feeder:start',
  'feeder:stop',

  // Realtime commands
  'feedhold',
  'cyclestart',
  'statusreport',
  'reset',
  'jogCancel',
  'feedOverride',
  'spindleOverride',
  'rapidOverride',
  'spindleStopOverride',

  // Read-only autolevel helpers
  'autolevel:stop',
  'autolevel:getProbeState',
  'autolevel:saveToFile',
];

// Single-byte commands that controllers act on immediately instead of queueing
// them behind buffered lines: cycle start, feed hold, status query, soft reset,
// and the TinyG/g2core queue flush.
const REALTIME_ASCII_COMMANDS = ['~', '!', '?', '\x18', '%'];

/**
 * @brief Checks whether a paused program is still pending in the controller, so that a line command sent now would run inside the program once it resumes.
 * @param workflowState - the current workflow state
 * @param machineIdle - true when the controller reports no queued or held motion
 * @param senderState - the sender state, with the number of lines sent and acknowledged
 * @param feederPending - true while the feeder waits for an acknowledgement
 * @return true when the workflow is paused and the controller has not finished everything streamed before the pause, or still holds it
 */
export const isPausedProgramPending = ({
  workflowState,
  machineIdle,
  senderState,
  feederPending,
}) => {
  if (workflowState !== WORKFLOW_STATE_PAUSED) {
    return false;
  }

  const { sent = 0, received = 0 } = { ...senderState };
  const senderDrained = (received >= sent);

  return !(machineIdle && senderDrained && !feederPending);
};

/**
 * @brief Checks whether data written by a client is a single realtime command byte rather than (part of) a line command.
 * @param data - the data the client asked to write
 * @return true for a single ASCII realtime character or a single extended-ASCII (0x80-0xFF) override byte
 */
export const isRealtimeWrite = (data) => {
  if (typeof data !== 'string' || data.length !== 1) {
    return false;
  }

  return REALTIME_ASCII_COMMANDS.includes(data) || (data.charCodeAt(0) >= 0x80 && data.charCodeAt(0) <= 0xff);
};
