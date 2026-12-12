import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED } from '../../lib/Workflow';
import { isRealtimeCommand } from './realtime';

// Client requests are the Socket.IO `command`, `write` and `writeln` requests: the Console, widgets,
// macros, pendants and scripts. The controller's own writes (tool-change sequences, queries, event
// hooks) do not go through these checks. A caller-supplied context does not change the decision.

export const CLIENT_REQUEST_COMMAND = 'command';
export const CLIENT_REQUEST_WRITE = 'write';
export const CLIENT_REQUEST_WRITELN = 'writeln';

// Commands that replace or remove the loaded program
const PROGRAM_CHANGE_COMMANDS = [
  'gcode:load',
  'gcode:unload',
  'macro:load',
  'watchdir:load',
];

// Commands that neither write to the serial port nor change the loaded program
const COMMANDS_WITHOUT_SERIAL_WRITES = [
  'autolevel:getProbeState',
  'autolevel:loadFromFile',
  'autolevel:saveToFile',
  'autolevel:applyProbeCompensation', // returns the compensated program, does not load it
];

const allow = () => ({ allowed: true });

const refuse = (description, why) => ({
  allowed: false,
  reason: `Refused ${description}: ${why}`,
});

/**
 * @brief Describes a client request for a refusal message, e.g. `command "homing"` or `writeln "G0 X10"`.
 * @param request - { type, cmd } for a command, { type, data } for a write
 * @return the description
 */
export const describeClientRequest = (request) => {
  const { type, cmd, data } = { ...request };

  if (type === CLIENT_REQUEST_COMMAND) {
    return `command "${cmd}"`;
  }

  return `${type} ${JSON.stringify(String(data))}`;
};

/**
 * @brief Checks whether the loaded program may be replaced or unloaded.
 * @param workflowState - the controller's Workflow state
 * @param description - what asks for the change, for the refusal message (e.g. `upload "part.gcode"`)
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkProgramChangeDuringJob = (workflowState, description) => {
  if (workflowState === WORKFLOW_STATE_IDLE) {
    return allow();
  }

  return refuse(description, 'a program is active. Stop the program before loading or unloading one.');
};

/**
 * @brief Checks a client request against a controller's rules for a running or paused program.
 * @param request - { type: 'command', cmd, args } or { type: 'write' | 'writeln', data }
 * @param rules - workflowState: the controller's Workflow state;
 *   commandsDuringJob: the commands a client may send while a program runs or is paused;
 *   realtimeCommandsDuringJob: the realtime characters a write may carry then, alone and with at
 *   most one line ending
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message for the requester
 */
export const checkClientRequestDuringJob = (request, rules) => {
  const { type, cmd, data } = { ...request };
  const { workflowState, commandsDuringJob, realtimeCommandsDuringJob } = rules;
  const description = describeClientRequest(request);

  if (type === CLIENT_REQUEST_COMMAND && PROGRAM_CHANGE_COMMANDS.includes(cmd)) {
    return checkProgramChangeDuringJob(workflowState, description);
  }

  if (workflowState === WORKFLOW_STATE_IDLE) {
    return allow();
  }

  const why = (workflowState === WORKFLOW_STATE_PAUSED)
    ? 'the program is paused and the command would change the state it resumes from. Resume or stop the program first.'
    : 'a program is running and the command would run inside it. Pause or stop the program first.';

  if (type === CLIENT_REQUEST_COMMAND) {
    const allowed = commandsDuringJob.includes(cmd) || COMMANDS_WITHOUT_SERIAL_WRITES.includes(cmd);
    return allowed ? allow() : refuse(description, why);
  }

  // A write during a job may only carry a realtime command, so no part of a line reaches the port
  return isRealtimeCommand(data, realtimeCommandsDuringJob) ? allow() : refuse(description, why);
};
