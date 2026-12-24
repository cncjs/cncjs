import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED } from '../../lib/Workflow';
import {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
  MANUAL_INTERVENTION_OPEN,
  MANUAL_INTERVENTION_PENDING,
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
// - isFeederHeld: true if the Feeder waits at a prompt (e.g. the M0 of a tool-change sequence)
// - pauseReason: 'M0', 'M1' or 'M6' when the program paused at that line, otherwise null (a pause
//   by the operator or on an error)
// - hasReachedPausePoint: true if the controller has answered every program line written and its
//   motion has stopped there (each controller decides from its own reports); at an M6, true once
//   the M6 handoff has settled (see job-stream-reservation.js)
// - isFeedHeldBeforePausePoint: true if the operator held the machine (feed hold or suspend) before
//   it reached the M0 or M6: cycle start then releases that hold only, and the program stays paused
// - manualIntervention: at an M6 pause with the Ignore M6 policy, MANUAL_INTERVENTION_PENDING until
//   the machine has stopped there, then MANUAL_INTERVENTION_OPEN until Resume; otherwise null
// - isJogging: true while a jog may still be running (Grbl: it reports Jog, or no status report
//   since the last jog line has shown otherwise); always false for controllers whose jog lines queue
//   like any other line
// - isToolChangeRunning: true while the built-in tool-change sequence owns the Feeder at an M6 pause
// - toolChangeAbortReason: why the tool change at the M6 pause did not finish (a sequence line
//   failed, or the operator stopped the sequence), or null
// - feederPromptId: the ID of the Feeder prompt the tool-change sequence waits at, or null
// - isProbeSequenceRunning: true while a probe sequence owns the Feeder
// - isHaltedUntilRestart: true if a reset halted the controller until it restarts (Marlin's M112);
//   absent for controllers that come back from a reset on their own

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
  'probe:preview',
];

// Commands that resume the job when it is paused; they all go through checkJobResumeRequest()
const JOB_RESUME_COMMANDS = [
  'gcode:resume',
  'resume',
  'cyclestart',
];

// The pause points a program can stop at, as named in a refusal message
const PAUSE_POINT_NAMES = {
  M0: 'the M0',
  M1: 'the M1',
  M6: 'the tool change (M6)',
};

// Commands that write cycle start. After Stop they would run the stopped job's held moves.
const CYCLE_START_COMMANDS = [
  'gcode:resume',
  'resume',
  'cyclestart',
  'feeder:start',
];

// The cycle start character of Grbl and TinyG
const CYCLE_START_CHARACTER = '~';

// Lines that start a jog (Grbl $J=)
const JOG_LINE = /^\s*\$J=/i;

const JOG_IN_PROGRESS = 'a jog is in progress. Only further jog commands are accepted until it has finished.';

const PARTIAL_MANUAL_LINE = 'an earlier write ended without a line ending, so the controller is still waiting for the rest of that line. Send the line ending first.';
const UNANSWERED_MANUAL_LINES = 'earlier commands are still waiting for the controller\'s reply. Try again once they are answered.';

const UNTERMINATED_WRITE_AT_M6 = 'at the tool change (M6) a write must end with a line ending. Without it the controller would wait for the rest of the line, and no other command could be sent until it arrived. Send the whole line.';

const PROBE_SEQUENCE_RUNNING = 'a probe sequence is running. Wait until it has finished, or stop it.';

const NO_FEEDER_PROMPT = 'no feeder prompt is waiting. Resume continues the program.';

const unfinishedToolChange = (abortReason) => `${abortReason} The program cannot resume past the unfinished tool change. Stop the program.`;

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
const explainJobState = ({ reservationPhase, workflowState, manualIntervention, isHaltedUntilRestart }) => {
  if (reservationPhase === JOB_STREAM_STARTING) {
    return 'the program is starting and its start hook is still running. Wait for it, or stop the program.';
  }

  if (reservationPhase === JOB_STREAM_SETTLING) {
    return 'the stopped program is still finishing: its last lines are unanswered or the machine is still moving. Try again when the machine is idle.';
  }

  // Another reset would not help: the controller already discards the moves when it restarts
  if ((reservationPhase === JOB_STREAM_AWAITING_DISCARD) && isHaltedUntilRestart) {
    return 'the controller halted on the reset (M112) and answers nothing until it restarts. Restart the controller (power cycle or its reset button).';
  }

  if (reservationPhase === JOB_STREAM_AWAITING_DISCARD) {
    return 'the stopped program still has moves held in the controller. Reset the controller to discard them.';
  }

  if (workflowState === WORKFLOW_STATE_PAUSED && manualIntervention === MANUAL_INTERVENTION_PENDING) {
    return 'the program paused at the tool change (M6), but the machine has not stopped there yet. Manual commands are accepted once it has.';
  }

  if (workflowState === WORKFLOW_STATE_PAUSED) {
    return 'the program is paused and the command would change the state it resumes from. Resume or stop the program first.';
  }

  return 'a program is running and the command would run inside it. Pause or stop the program first.';
};

// The most lines of a gcode command a refusal message names
const DESCRIBED_GCODE_LINES = 3;

/**
 * @brief Describes a client request for a refusal message, e.g. `command "homing"`,
 *   `command "gcode" ("M3 S1000")` or `writeln "G0 X10"`. A gcode command names its lines, since
 *   widget buttons (Spindle, Axes, macros) all send that command.
 * @param request - { type, cmd, args } for a command, { type, data } for a write
 * @return the description
 */
export const describeClientRequest = (request) => {
  const { type, cmd, args = [], data } = { ...request };

  if ((type === CLIENT_REQUEST_COMMAND) && (cmd === 'gcode')) {
    const lines = toLines(args[0]);
    const named = lines.slice(0, DESCRIBED_GCODE_LINES).map((line) => JSON.stringify(line));
    const more = lines.length - named.length;
    if (more > 0) {
      named.push(`and ${more} more`);
    }
    return (named.length > 0) ? `command "gcode" (${named.join(', ')})` : 'command "gcode"';
  }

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
    return refuse(description, PARTIAL_MANUAL_LINE);
  }

  if (unansweredManualLines > 0) {
    return refuse(description, UNANSWERED_MANUAL_LINES);
  }

  return allow();
};

/**
 * @brief Checks whether the job may resume: every resume path (Resume, its alias, Cycle Start and a
 *   raw cycle start character) goes through this check while a job is paused. Without a job, while
 *   the start hook runs or while the job runs (cycle start after a feed hold, which may have program
 *   lines buffered), cycle start is a machine control and allowed.
 * @param jobState - the job state (see the top of this file)
 * @param description - what asks for the resume, for the refusal message (e.g. `command "gcode:resume"`)
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkJobResumeRequest = (jobState, description) => {
  const {
    reservationPhase,
    workflowState,
    isFeederIdle,
    unansweredManualLines,
    hasPartialManualLine,
    pauseReason,
    hasReachedPausePoint,
    isFeedHeldBeforePausePoint,
    isJogging,
    toolChangeAbortReason,
  } = jobState;

  if ((reservationPhase === JOB_STREAM_SETTLING) || (reservationPhase === JOB_STREAM_AWAITING_DISCARD)) {
    return refuse(description, explainJobState(jobState));
  }

  if ((reservationPhase !== JOB_STREAM_ACTIVE) || (workflowState !== WORKFLOW_STATE_PAUSED)) {
    return allow();
  }

  // The machine is somewhere in the tool-change sequence, with the old tool or no offset set
  if (toolChangeAbortReason) {
    return refuse(description, unfinishedToolChange(toolChangeAbortReason));
  }

  if (!isFeederIdle) {
    return refuse(description, 'commands in the feeder (e.g. a tool-change sequence) have not finished. Continue or stop them first.');
  }

  if (hasPartialManualLine) {
    return refuse(description, PARTIAL_MANUAL_LINE);
  }

  // A reply to a manual line would be taken for a program line's reply once the job runs again
  if (unansweredManualLines > 0) {
    return refuse(description, UNANSWERED_MANUAL_LINES);
  }

  // Grbl refuses program lines while it jogs
  if (isJogging) {
    return refuse(description, 'a jog is still running. Resume once the machine has stopped.');
  }

  // The program paused when the line was sent, not when the machine got there. Resuming before
  // that would spend the Resume on a pause the machine has not reached, and the machine would stop
  // at it later on its own or not at all (#1099).
  const pausePoint = PAUSE_POINT_NAMES[pauseReason];
  if (pausePoint && !hasReachedPausePoint) {
    // Cycle start releases a feed hold on the way to the M6; the controller keeps the program paused
    if (isFeedHeldBeforePausePoint) {
      return allow();
    }

    return refuse(description, `the program has not reached ${pausePoint} yet: the controller is still running the lines before it. Resume once the machine has stopped there.`);
  }

  return allow();
};

/**
 * @brief Checks that a request answers the tool-change sequence's current prompt: it must carry the
 *   prompt's ID. An ID is used once: the prompt closes when it is answered, and the next prompt has
 *   a new ID, so a repeated or late answer, or one for a prompt that Stop or a reset discarded,
 *   matches no prompt.
 * @param jobState - the job state (see the top of this file)
 * @param description - the request, for the refusal message
 * @param promptId - the prompt ID the request carries, if any
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
const checkToolChangePromptAnswer = (jobState, description, promptId) => {
  const { isFeederHeld, feederPromptId } = jobState;

  if (!isFeederHeld || !feederPromptId) {
    return refuse(description, 'the tool change is running and no prompt of it is waiting. Stop the program to cancel the tool change.');
  }

  if (!promptId) {
    return refuse(description, 'the tool-change prompt can only be answered from its dialog, which identifies the prompt it answers.');
  }

  if (promptId !== feederPromptId) {
    return refuse(description, 'the tool-change prompt it answers is no longer open. Answer the prompt shown now.');
  }

  return allow();
};

/**
 * @brief Checks whether the Feeder may continue (feeder:start). While a job owns the stream, it only
 *   continues a Feeder prompt, never the program. A prompt of the tool-change sequence needs its ID.
 * @param jobState - the job state (see the top of this file)
 * @param description - what asks to continue, for the refusal message
 * @param promptId - the prompt ID the request carries, if any
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkFeederContinueRequest = (jobState, description, promptId = null) => {
  const { reservationPhase, isFeederHeld, isToolChangeRunning, toolChangeAbortReason } = jobState;

  if (reservationPhase !== JOB_STREAM_ACTIVE) {
    return allow();
  }

  if (isToolChangeRunning) {
    return checkToolChangePromptAnswer(jobState, description, promptId);
  }

  // The sequence and its prompt are gone; "Resume continues the program" would not hold either
  if (toolChangeAbortReason) {
    return refuse(description, unfinishedToolChange(toolChangeAbortReason));
  }

  if (!isFeederHeld) {
    return refuse(description, NO_FEEDER_PROMPT);
  }

  return allow();
};

/**
 * @brief Checks whether the Feeder may be stopped (feeder:stop). While the tool-change sequence runs,
 *   only its current prompt can stop it, with the prompt's ID; elsewhere feeder:stop clears the
 *   Feeder as before.
 * @param jobState - the job state (see the top of this file)
 * @param description - what asks to stop, for the refusal message
 * @param promptId - the prompt ID the request carries, if any
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
export const checkFeederStopRequest = (jobState, description, promptId = null) => {
  const { reservationPhase, isToolChangeRunning } = jobState;

  if ((reservationPhase === JOB_STREAM_ACTIVE) && isToolChangeRunning) {
    return checkToolChangePromptAnswer(jobState, description, promptId);
  }

  return allow();
};

/**
 * @brief Takes the prompt ID from the options of feeder:start or feeder:stop.
 * @param options - the request's first argument, e.g. { promptId }
 * @return the prompt ID, or null
 */
export const getPromptId = (options) => {
  const { promptId = null } = { ...options };

  return (typeof promptId === 'string' && promptId.length > 0) ? promptId : null;
};

/**
 * @brief Checks a manual command while manual intervention is open at an M6 pause: one request at
 *   a time, so that every reply is the answer to a request already admitted, and while a jog runs
 *   only further jog lines.
 * @param jobState - the job state (see the top of this file)
 * @param description - the request, for the refusal message
 * @param lines - the lines the request writes, or null if they are not known (a command other than
 *   `gcode`)
 * @return { allowed: true }, or { allowed: false, reason } with the refusal message
 */
const checkManualInterventionRequest = (jobState, description, lines) => {
  const {
    isFeederIdle,
    unansweredManualLines,
    hasPartialManualLine,
    isJogging,
  } = jobState;

  if (!isFeederIdle) {
    return refuse(description, 'commands are still running in the feeder. Try again once they have finished.');
  }

  if (hasPartialManualLine) {
    return refuse(description, PARTIAL_MANUAL_LINE);
  }

  if (unansweredManualLines > 0) {
    return refuse(description, UNANSWERED_MANUAL_LINES);
  }

  const isJogRequest = Array.isArray(lines) && (lines.length > 0) && lines.every((line) => JOG_LINE.test(line));
  if (isJogging && !isJogRequest) {
    return refuse(description, JOG_IN_PROGRESS);
  }

  return allow();
};

/**
 * @brief Splits what a request writes into its non-empty lines.
 * @param data - a string, or an array of strings (the `gcode` command's commands)
 * @return the lines
 */
const toLines = (data) => {
  const text = Array.isArray(data) ? data.join('\n') : String(data ?? '');

  return text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line.length > 0);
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
  const { type, cmd, args = [], data } = { ...request };
  const { jobState, commandsDuringJob, realtimeCommandsDuringJob } = rules;
  const isManualInterventionOpen = (jobState.manualIntervention === MANUAL_INTERVENTION_OPEN) &&
    (jobState.reservationPhase === JOB_STREAM_ACTIVE) && (jobState.workflowState === WORKFLOW_STATE_PAUSED);
  const description = describeClientRequest(request);

  if (type === CLIENT_REQUEST_COMMAND && JOB_START_COMMANDS.includes(cmd)) {
    return checkJobStartRequest(jobState, description);
  }

  if (type === CLIENT_REQUEST_COMMAND && PROGRAM_CHANGE_COMMANDS.includes(cmd)) {
    return checkProgramChangeDuringJob(jobState, description);
  }

  // The reply to any other line would be taken for the reply to a line of the sequence
  if (jobState.isProbeSequenceRunning) {
    const isMachineControl = (type === CLIENT_REQUEST_COMMAND)
      ? (cmd === 'probe:stop' || commandsDuringJob.includes(cmd) || COMMANDS_WITHOUT_SERIAL_WRITES.includes(cmd))
      : isRealtimeCommand(data, realtimeCommandsDuringJob);
    return isMachineControl ? allow() : refuse(description, PROBE_SEQUENCE_RUNNING);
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
    if (!allowed && isManualInterventionOpen) {
      return checkManualInterventionRequest(jobState, description, (cmd === 'gcode') ? toLines(args[0]) : null);
    }
    if (!allowed) {
      return refuse(description, why);
    }

    if (JOB_RESUME_COMMANDS.includes(cmd)) {
      return checkJobResumeRequest(jobState, description);
    }

    if (cmd === 'feeder:start') {
      return checkFeederContinueRequest(jobState, description, getPromptId(args[0]));
    }

    if (cmd === 'feeder:stop') {
      return checkFeederStopRequest(jobState, description, getPromptId(args[0]));
    }

    return allow();
  }

  // A write during a job may only carry a realtime command, so no part of a line reaches the port
  const realtimeCommands = isStopped
    ? realtimeCommandsDuringJob.filter((command) => command !== CYCLE_START_CHARACTER)
    : realtimeCommandsDuringJob;
  if (!isRealtimeCommand(data, realtimeCommands) && isManualInterventionOpen) {
    // A raw write must complete its line: a partial line would block every request after it,
    // including the line ending that completes it (one request at a time)
    if ((type === CLIENT_REQUEST_WRITE) && !/[\r\n]$/.test(String(data ?? ''))) {
      return refuse(description, UNTERMINATED_WRITE_AT_M6);
    }
    return checkManualInterventionRequest(jobState, description, toLines(data));
  }
  if (!isRealtimeCommand(data, realtimeCommands)) {
    return refuse(description, why);
  }

  // A raw cycle start is a resume path too
  if (isRealtimeCommand(data, [CYCLE_START_CHARACTER])) {
    return checkJobResumeRequest(jobState, description);
  }

  return allow();
};
