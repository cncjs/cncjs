import {
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING,
} from '../../lib/Workflow';

/**
 * Whether commands from clients may reach the controller while a program (job) is loaded:
 * - ALLOWED: no job is active, or the job is paused at a point where intervening is intended
 *   (an M6 tool change, once the controller is idle).
 * - RUNNING: the job is running; a line command would be spliced into the program stream.
 * - PAUSED_PENDING: the job is paused but the controller still holds part of it (unacknowledged
 *   lines, queued or held motion); a line command would run inside the program after resuming.
 * - PAUSED_LOCKED: the job is paused and the controller is idle at the pause point; a line command
 *   would run now but change the state (position, modal state, offsets) the program resumes from.
 * - PAUSED_JOGGING: the job is paused for an M6 tool change and the controller is executing a jog a
 *   client sent; further jog commands are accepted, other line commands are refused until it ends
 *   (Grbl rejects G-code while jogging).
 */
export const CLIENT_COMMAND_POLICY_ALLOWED = 'allowed';
export const CLIENT_COMMAND_POLICY_RUNNING = 'running';
export const CLIENT_COMMAND_POLICY_PAUSED_PENDING = 'paused-pending';
export const CLIENT_COMMAND_POLICY_PAUSED_LOCKED = 'paused-locked';
export const CLIENT_COMMAND_POLICY_PAUSED_JOGGING = 'paused-jogging';

/**
 * Client commands that cannot splice G-code into a running or paused program. They are
 * workflow controls, realtime overrides, or load/query operations that do not send line
 * commands to the controller. Every other client command is refused while a job is active,
 * unless the policy is CLIENT_COMMAND_POLICY_ALLOWED.
 */
export const CLIENT_COMMANDS_ALLOWED_DURING_JOB = [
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

/**
 * Read-only queries that may be sent while a paused job is locked (the controller is idle at
 * the pause point, so the reply cannot be mistaken for a program reply). Matched against the
 * whole line: `$N0=...` (set a startup block) or `$C` (check mode) are not read-only.
 */
export const READ_ONLY_QUERIES = ['$$', '$#', '$G', '$I', '$N'];

// Single-byte commands that controllers act on immediately instead of queueing
// them behind buffered lines: cycle start, feed hold, status query, soft reset,
// and the TinyG/g2core queue flush.
const REALTIME_ASCII_COMMANDS = ['~', '!', '?', '\x18', '%'];

/**
 * @brief Decides whether commands from clients may reach the controller in the current job state.
 * @param workflowState - the current workflow state
 * @param machineIdle - true when the controller reports no queued or held motion
 * @param machineJogging - true when the controller reports that it executes a jog (Grbl's Jog state); optional
 * @param senderState - the sender state, with the number of lines sent and acknowledged
 * @param feederPending - true while the feeder waits for an acknowledgement
 * @param pauseReason - the reason the sender is held (e.g. { data: 'M6' }), or null
 * @return one of the CLIENT_COMMAND_POLICY_* values
 */
export const getClientCommandPolicy = ({
  workflowState,
  machineIdle,
  machineJogging = false,
  senderState,
  feederPending,
  pauseReason,
}) => {
  if (workflowState === WORKFLOW_STATE_RUNNING) {
    return CLIENT_COMMAND_POLICY_RUNNING;
  }

  if (workflowState !== WORKFLOW_STATE_PAUSED) {
    return CLIENT_COMMAND_POLICY_ALLOWED;
  }

  const { sent = 0, received = 0 } = { ...senderState };
  const senderDrained = (received >= sent);
  if (!senderDrained || feederPending) {
    return CLIENT_COMMAND_POLICY_PAUSED_PENDING;
  }

  // An M6 pause (ignore-M6 or manual tool change policy) exists so the operator can change
  // the tool: jog, probe and re-zero. Keep it open once the controller is idle, and keep jogging
  // possible while a jog is executing: a jog only follows the program once the program has been
  // drained, and a handwheel sends the next jog long before the previous one ends.
  const isToolChange = Boolean(pauseReason && pauseReason.data === 'M6');
  if (!machineIdle) {
    return (isToolChange && machineJogging)
      ? CLIENT_COMMAND_POLICY_PAUSED_JOGGING
      : CLIENT_COMMAND_POLICY_PAUSED_PENDING;
  }

  if (isToolChange) {
    return CLIENT_COMMAND_POLICY_ALLOWED;
  }

  return CLIENT_COMMAND_POLICY_PAUSED_LOCKED;
};

/**
 * @brief Checks whether a paused program is still pending in the controller, so that a line command sent now would run inside the program once it resumes.
 * @param state - the same arguments as getClientCommandPolicy
 * @return true when the policy is CLIENT_COMMAND_POLICY_PAUSED_PENDING
 */
export const isPausedProgramPending = (state) => (
  getClientCommandPolicy(state) === CLIENT_COMMAND_POLICY_PAUSED_PENDING
);

/**
 * @brief Returns the realtime command a client write consists of, ignoring a trailing line ending (the Console sends `?` as `?\n`).
 * @param data - the data the client asked to write
 * @return the single realtime character (ASCII realtime command or extended-ASCII 0x80-0xFF override byte), or null when the data is (part of) a line command
 */
export const toRealtimeCommand = (data) => {
  if (typeof data !== 'string') {
    return null;
  }

  const command = data.replace(/\r?\n$/, '');
  if (command.length !== 1) {
    return null;
  }

  const code = command.charCodeAt(0);
  if (REALTIME_ASCII_COMMANDS.includes(command) || (code >= 0x80 && code <= 0xff)) {
    return command;
  }

  return null;
};

/**
 * @brief Checks whether client data consists of jog commands only (`$J=...` lines, Grbl).
 * @param data - one or more lines, with or without line endings
 * @return true when every non-empty line is a jog command
 */
export const isJogCommand = (data) => {
  if (typeof data !== 'string') {
    return false;
  }
  const lines = data.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
  return (lines.length > 0) && lines.every(line => /^\$J=/i.test(line));
};

/**
 * @brief Checks whether a client write is one read-only query line, such as `$$` or `$G`.
 * @param data - the data the client asked to write, with or without a trailing line ending
 * @return true when the line, without its line ending and surrounding whitespace, is in READ_ONLY_QUERIES
 */
export const isReadOnlyQuery = (data) => (
  typeof data === 'string' && READ_ONLY_QUERIES.includes(data.trim())
);

/**
 * @brief Builds the message shown to a client whose request was refused.
 * @param request - a short description of the request
 * @param policy - the CLIENT_COMMAND_POLICY_* value that caused the refusal
 * @param isQuery - true when the request was a read-only query
 * @return the message for the client's console and the server log
 */
export const getRefusalMessage = (request, policy, isQuery = false) => {
  const reasons = {
    [CLIENT_COMMAND_POLICY_RUNNING]: 'a program is running and the command would be inserted into it at an unpredictable point. Pause or stop the program first.',
    [CLIENT_COMMAND_POLICY_PAUSED_PENDING]: 'the program is paused but the controller still holds part of it, so the command would run inside the program after resuming. Resume or stop the program first.',
    [CLIENT_COMMAND_POLICY_PAUSED_LOCKED]: 'the program is paused and the command would change the state (position, modal state, offsets) the program resumes from. Resume or stop the program first.',
    [CLIENT_COMMAND_POLICY_PAUSED_JOGGING]: 'a jog is in progress. Only further jog commands are accepted until it has finished.',
  };
  const reason = reasons[policy] || 'a program is active.';
  const hint = isQuery
    ? ' Settings and parameters can be queried when no program is running or the controller is idle at a pause.'
    : '';

  return `Refused ${request}: ${reason}${hint}`;
};
