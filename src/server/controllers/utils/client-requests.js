import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED } from '../../lib/Workflow';
import {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
} from './job-stream-reservation';
import { isRealtimeCommand } from './realtime';

// Client requests are the Socket.IO `command`, `write` and `writeln` requests: the Console, widgets,
// macros, pendants and scripts. The controller's own writes (tool-change sequences, queries, event
// hooks) do not go through these checks. A caller-supplied context does not change the decision.
//
// The checks decide on a job state the controller collects (see its getJobState()):
// - reservationPhase: the phase of the job's stream reservation (job-stream-reservation.js)
// - workflowState: the Workflow state
// - isProgramLoaded: true if the Sender holds a program
// - isFeederIdle: true if the Feeder has no queued commands and is not held at a prompt
// - unansweredManualLines: manual lines written and not answered yet
// - hasPartialManualLine: true if a manual write ended without a line ending

export const CLIENT_REQUEST_COMMAND = 'command';
export const CLIENT_REQUEST_WRITE = 'write';
export const CLIENT_REQUEST_WRITELN = 'writeln';

// Commands that start the loaded program
const JOB_START_COMMANDS = [
  'gcode:start',
  'start',
];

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

// Commands that write cycle start. After Stop they would run the stopped job's held moves.
const CYCLE_START_COMMANDS = [
  'gcode:resume',
  'resume',
  'cyclestart',
  'feeder:start',
];

// The cycle start character of Grbl and TinyG
const CYCLE_START_CHARACTER = '~';

const allow = () => ({ allowed: true });

const refuse = (description, why) => ({
  allowed: false,
  reason: `Refused ${description}: ${why}`,
});

/**
 * @brief Explains, for a refusal message, why the job keeps the serial stream.
 * @param jobState - the job state (see the top of this file)
 * @return the explanation
 */
const explainJobState = ({ reservationPhase, workflowState }) => {
  if (reservationPhase === JOB_STREAM_STARTING) {
    return 'the program is starting and its start hook is still running. Wait for it, or stop the program.';
  }

  if (reservationPhase === JOB_STREAM_SETTLING) {
    return 'the stopped program is still finishing: its last lines are unanswered or the machine is still moving. Try again when the machine is idle.';
  }

  if (reservationPhase === JOB_STREAM_AWAITING_DISCARD) {
    return 'the stopped program still has moves held in the controller. Reset the controller to discard them.';
  }

  if (workflowState === WORKFLOW_STATE_PAUSED) {
    return 'the program is paused and the command would change the state it resumes from. Resume or stop the program first.';
  }

  return 'a program is running and the command would run inside it. Pause or stop the program first.';
};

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
 * @param jobState - the job state (see the top of this file)
 * @param description - what asks for the change, for the refusal message (e.g. `upload "part.gcode"`)
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkProgramChangeDuringJob = (jobState, description) => {
  const { reservationPhase } = jobState;

  if (reservationPhase === JOB_STREAM_FREE) {
    return allow();
  }

  if (reservationPhase === JOB_STREAM_ACTIVE) {
    return refuse(description, 'a program is active. Stop the program before loading or unloading one.');
  }

  return refuse(description, explainJobState(jobState));
};

/**
 * @brief Checks whether the loaded program may start: the stream must be free, a program loaded,
 *   and no manual command queued, held at a prompt, unanswered or written without its line ending.
 * @param jobState - the job state (see the top of this file)
 * @param description - what asks for the start, for the refusal message (e.g. `command "gcode:start"`)
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkJobStartRequest = (jobState, description) => {
  const {
    reservationPhase,
    workflowState,
    isProgramLoaded,
    isFeederIdle,
    unansweredManualLines,
    hasPartialManualLine,
  } = jobState;

  if ((reservationPhase !== JOB_STREAM_FREE) || (workflowState !== WORKFLOW_STATE_IDLE)) {
    return refuse(description, explainJobState(jobState));
  }

  if (!isProgramLoaded) {
    return refuse(description, 'no program is loaded.');
  }

  if (!isFeederIdle) {
    return refuse(description, 'commands are still queued in the feeder or waiting at its prompt. Let them finish, or stop the feeder, first.');
  }

  if (hasPartialManualLine) {
    return refuse(description, 'an earlier write ended without a line ending, so the controller is still waiting for the rest of that line. Send the line ending first.');
  }

  if (unansweredManualLines > 0) {
    return refuse(description, 'earlier commands are still waiting for the controller\'s reply. Try again once they are answered.');
  }

  return allow();
};

/**
 * @brief Checks a client request against a controller's rules for the job that owns the stream.
 * @param request - { type: 'command', cmd, args } or { type: 'write' | 'writeln', data }
 * @param rules - jobState: the job state (see the top of this file);
 *   commandsDuringJob: the commands a client may send while a job owns the stream;
 *   realtimeCommandsDuringJob: the realtime characters a write may carry then, alone and with at
 *   most one line ending
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message for the requester
 */
export const checkClientRequestDuringJob = (request, rules) => {
  const { type, cmd, data } = { ...request };
  const { jobState, commandsDuringJob, realtimeCommandsDuringJob } = rules;
  const description = describeClientRequest(request);

  if (type === CLIENT_REQUEST_COMMAND && JOB_START_COMMANDS.includes(cmd)) {
    return checkJobStartRequest(jobState, description);
  }

  if (type === CLIENT_REQUEST_COMMAND && PROGRAM_CHANGE_COMMANDS.includes(cmd)) {
    return checkProgramChangeDuringJob(jobState, description);
  }

  if (jobState.reservationPhase === JOB_STREAM_FREE) {
    return allow();
  }

  // After Stop, cycle start would run the stopped job's remaining moves
  const isStopped = (jobState.reservationPhase === JOB_STREAM_SETTLING) ||
    (jobState.reservationPhase === JOB_STREAM_AWAITING_DISCARD);
  const why = explainJobState(jobState);

  if (type === CLIENT_REQUEST_COMMAND) {
    const isJobCommand = commandsDuringJob.includes(cmd) && !(isStopped && CYCLE_START_COMMANDS.includes(cmd));
    const allowed = isJobCommand || COMMANDS_WITHOUT_SERIAL_WRITES.includes(cmd);
    return allowed ? allow() : refuse(description, why);
  }

  // A write during a job may only carry a realtime command, so no part of a line reaches the port
  const realtimeCommands = isStopped
    ? realtimeCommandsDuringJob.filter((command) => command !== CYCLE_START_CHARACTER)
    : realtimeCommandsDuringJob;
  return isRealtimeCommand(data, realtimeCommands) ? allow() : refuse(description, why);
};
