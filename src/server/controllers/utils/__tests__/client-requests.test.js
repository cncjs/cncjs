/* eslint-env jest */
import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED, WORKFLOW_STATE_RUNNING } from '../../../lib/Workflow';
import {
  checkClientRequestDuringJob,
  checkFeederContinueRequest,
  checkFeederStopRequest,
  checkJobResumeRequest,
  checkJobStartRequest,
  checkProgramChangeDuringJob,
  describeClientRequest,
  getPromptId,
} from '../client-requests';
import {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
  MANUAL_INTERVENTION_OPEN,
  MANUAL_INTERVENTION_PENDING,
} from '../job-stream-reservation';

const jobState = (overrides = {}) => ({
  reservationPhase: JOB_STREAM_FREE,
  workflowState: WORKFLOW_STATE_IDLE,
  isProgramLoaded: true,
  isFeederIdle: true,
  unansweredManualLines: 0,
  hasPartialManualLine: false,
  isFeederHeld: false,
  pauseReason: null,
  hasReachedPausePoint: false,
  ...overrides,
});

const running = jobState({ reservationPhase: JOB_STREAM_ACTIVE, workflowState: WORKFLOW_STATE_RUNNING });
const paused = jobState({ reservationPhase: JOB_STREAM_ACTIVE, workflowState: WORKFLOW_STATE_PAUSED });
const starting = jobState({ reservationPhase: JOB_STREAM_STARTING });
const settling = jobState({ reservationPhase: JOB_STREAM_SETTLING });
const awaitingDiscard = jobState({ reservationPhase: JOB_STREAM_AWAITING_DISCARD });

const rules = (state) => ({
  jobState: state,
  commandsDuringJob: ['feedhold', 'reset', 'cyclestart', 'gcode:resume', 'feeder:start'],
  realtimeCommandsDuringJob: ['?', '!', '~'],
});

const check = (request, state) => checkClientRequestDuringJob(request, rules(state));

describe('describeClientRequest', () => {
  test('names a command and quotes written data', () => {
    expect(describeClientRequest({ type: 'command', cmd: 'homing' })).toBe('command "homing"');
    expect(describeClientRequest({ type: 'command', cmd: 'gcode', args: ['M3 S1000'] })).toBe('command "gcode" ("M3 S1000")');
    expect(describeClientRequest({ type: 'command', cmd: 'gcode', args: [['G91', 'G0 X1', 'G90']] }))
      .toBe('command "gcode" ("G91", "G0 X1", "G90")');
    expect(describeClientRequest({ type: 'command', cmd: 'gcode', args: ['G91\nG38.2 Z-10 F20\nG90\nG10 L20 P1 Z0\nG0 Z5'] }))
      .toBe('command "gcode" ("G91", "G38.2 Z-10 F20", "G90", and 2 more)');
    expect(describeClientRequest({ type: 'command', cmd: 'gcode', args: [] })).toBe('command "gcode"');
    expect(describeClientRequest({ type: 'writeln', data: 'G0 X1' })).toBe('writeln "G0 X1"');
    expect(describeClientRequest({ type: 'write', data: 'M5\n' })).toBe('write "M5\\n"');
  });
});

describe('checkProgramChangeDuringJob', () => {
  test('allows a change while the stream is free', () => {
    expect(checkProgramChangeDuringJob(jobState(), 'upload "a.gcode"')).toEqual({ allowed: true });
  });

  test.each([
    ['running', running],
    ['paused', paused],
  ])('refuses a change while the program is %s', (name, state) => {
    const result = checkProgramChangeDuringJob(state, 'upload "a.gcode"');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/^Refused upload "a\.gcode": a program is active/);
  });

  test('refuses a change while a stopped program is still finishing', () => {
    expect(checkProgramChangeDuringJob(settling, 'upload "a.gcode"').reason)
      .toMatch(/^Refused upload "a\.gcode": the stopped program is still finishing/);
    expect(checkProgramChangeDuringJob(awaitingDiscard, 'upload "a.gcode"').reason)
      .toMatch(/^Refused upload "a\.gcode": the stopped program still has moves held in the controller/);
  });
});

describe('checkJobStartRequest', () => {
  test('allows a start with a free stream, a loaded program and no manual command outstanding', () => {
    expect(checkJobStartRequest(jobState(), 'command "gcode:start"')).toEqual({ allowed: true });
  });

  test.each([
    ['the program runs', running, /a program is running/],
    ['the program is paused', paused, /the program is paused/],
    ['a stopped program is finishing', settling, /the stopped program is still finishing/],
    ['a stopped program has held moves', awaitingDiscard, /moves held in the controller/],
    ['no program is loaded', jobState({ isProgramLoaded: false }), /no program is loaded/],
    ['the feeder has queued or held commands', jobState({ isFeederIdle: false }), /queued in the feeder or waiting at its prompt/],
    ['a write has no line ending', jobState({ hasPartialManualLine: true }), /ended without a line ending/],
    ['a manual line is unanswered', jobState({ unansweredManualLines: 1 }), /still waiting for the controller's reply/],
  ])('refuses a start when %s', (name, state, reason) => {
    const result = checkJobStartRequest(state, 'command "gcode:start"');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/^Refused command "gcode:start": /);
    expect(result.reason).toMatch(reason);
  });
});

describe('checkClientRequestDuringJob', () => {
  test('allows every request except a start without a program while the stream is free', () => {
    expect(check({ type: 'command', cmd: 'homing', args: [] }, jobState())).toEqual({ allowed: true });
    expect(check({ type: 'writeln', data: 'G0 X1' }, jobState())).toEqual({ allowed: true });
    expect(check({ type: 'command', cmd: 'gcode:start', args: [] }, jobState({ isProgramLoaded: false })).allowed).toBe(false);
  });

  test('checks start and its alias with the start conditions', () => {
    expect(check({ type: 'command', cmd: 'gcode:start', args: [] }, jobState()).allowed).toBe(true);
    expect(check({ type: 'command', cmd: 'start', args: [] }, jobState({ unansweredManualLines: 2 })).allowed).toBe(false);
    expect(check({ type: 'command', cmd: 'gcode:start', args: [] }, running).allowed).toBe(false);
  });

  test('allows the listed commands and the commands without serial writes during a job', () => {
    expect(check({ type: 'command', cmd: 'feedhold', args: [] }, running).allowed).toBe(true);
    expect(check({ type: 'command', cmd: 'autolevel:getProbeState', args: [] }, running).allowed).toBe(true);
  });

  test('refuses any other command during a job', () => {
    const result = check({ type: 'command', cmd: 'gcode', args: ['M5'] }, running);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('Refused command "gcode" ("M5"): a program is running and the command would run inside it. Pause or stop the program first.');
  });

  test('gives the pause as the reason while the program is paused', () => {
    const result = check({ type: 'writeln', data: 'M5' }, paused);

    expect(result.reason).toBe('Refused writeln "M5": the program is paused and the command would change the state it resumes from. Resume or stop the program first.');
  });

  test('allows a write of one listed realtime character with at most one line ending', () => {
    ['?', '?\n', '?\r', '?\r\n', '!', '~'].forEach((data) => {
      expect(check({ type: 'write', data }, running).allowed).toBe(true);
    });
  });

  test('refuses a write with more than a realtime character, or an unlisted one', () => {
    ['?\n\n', '??', '?G0', 'G0 X1\n', '\x18', '\x91'].forEach((data) => {
      expect(check({ type: 'write', data }, running).allowed).toBe(false);
    });
  });

  test.each([
    ['still finishing', settling],
    ['holding its moves', awaitingDiscard],
  ])('refuses every cycle start path while a stopped program is %s', (name, state) => {
    ['cyclestart', 'gcode:resume', 'feeder:start'].forEach((cmd) => {
      expect(check({ type: 'command', cmd, args: [] }, state).allowed).toBe(false);
    });
    expect(check({ type: 'write', data: '~' }, state).allowed).toBe(false);
    expect(check({ type: 'command', cmd: 'feedhold', args: [] }, state).allowed).toBe(true);
    expect(check({ type: 'command', cmd: 'reset', args: [] }, state).allowed).toBe(true);
    expect(check({ type: 'write', data: '?' }, state).allowed).toBe(true);
  });

  test('while the start hook runs, lines, a program change and another start are refused; its prompt can be answered', () => {
    expect(check({ type: 'writeln', data: 'M5' }, starting).reason).toMatch(/its start hook is still running/);
    expect(check({ type: 'command', cmd: 'gcode:load', args: [] }, starting).reason).toMatch(/its start hook is still running/);
    expect(check({ type: 'command', cmd: 'gcode:start', args: [] }, starting).allowed).toBe(false);
    expect(check({ type: 'command', cmd: 'feeder:start', args: [] }, starting).allowed).toBe(true);
    expect(check({ type: 'command', cmd: 'reset', args: [] }, starting).allowed).toBe(true);
  });

  test.each(['gcode:load', 'gcode:unload', 'macro:load', 'watchdir:load'])('refuses %s with the program change reason', (cmd) => {
    const result = check({ type: 'command', cmd, args: [] }, paused);

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/a program is active\. Stop the program before loading or unloading one\.$/);
  });
});

describe('checkJobResumeRequest', () => {
  const resume = (state) => checkJobResumeRequest(state, 'command "gcode:resume"');

  test('allows cycle start without a job, during the start hook and while the job runs', () => {
    expect(resume(jobState())).toEqual({ allowed: true });
    expect(resume(starting)).toEqual({ allowed: true });
    expect(resume(running)).toEqual({ allowed: true });
  });

  test('refuses it after Stop', () => {
    expect(resume(settling).allowed).toBe(false);
    expect(resume(awaitingDiscard).allowed).toBe(false);
  });

  test('allows resuming a pause by the operator or on an error once nothing manual is outstanding', () => {
    expect(resume(paused)).toEqual({ allowed: true });
  });

  test('refuses a resume while the feeder or a manual line is not done', () => {
    expect(resume({ ...paused, isFeederIdle: false }).reason).toMatch(/commands in the feeder .* have not finished/);
    expect(resume({ ...paused, unansweredManualLines: 1 }).reason).toMatch(/still waiting for the controller's reply/);
    expect(resume({ ...paused, hasPartialManualLine: true }).reason).toMatch(/without a line ending/);
  });

  test.each([
    ['M0', 'the M0'],
    ['M1', 'the M1'],
    ['M6', 'the tool change \\(M6\\)'],
  ])('refuses a resume at %s until the machine has reached it', (pauseReason, name) => {
    const result = resume({ ...paused, pauseReason });

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(new RegExp(`the program has not reached ${name} yet`));
    expect(resume({ ...paused, pauseReason, hasReachedPausePoint: true })).toEqual({ allowed: true });
  });

  test('allows cycle start to release a feed hold on the way to the M6; the controller keeps the job paused', () => {
    expect(resume({ ...paused, pauseReason: 'M6', isFeedHeldBeforePausePoint: true })).toEqual({ allowed: true });
    expect(resume({ ...paused, pauseReason: 'M6', isFeedHeldBeforePausePoint: true, isFeederIdle: false }).allowed).toBe(false);
  });
});

describe('checkFeederContinueRequest', () => {
  test('during a job, feeder:start continues a feeder prompt only', () => {
    expect(checkFeederContinueRequest(paused, 'command "feeder:start"').reason)
      .toMatch(/no feeder prompt is waiting\. Resume continues the program\.$/);
    expect(checkFeederContinueRequest({ ...paused, isFeederHeld: true }, 'command "feeder:start"')).toEqual({ allowed: true });
  });

  test('without a job, feeder:start keeps its behaviour', () => {
    expect(checkFeederContinueRequest(jobState(), 'command "feeder:start"')).toEqual({ allowed: true });
  });
});

describe('prompts of the built-in tool-change sequence', () => {
  const inSequence = { ...paused, pauseReason: 'M6', hasReachedPausePoint: true, isToolChangeRunning: true };
  const atPrompt = { ...inSequence, isFeederIdle: false, isFeederHeld: true, feederPromptId: 'prompt-b' };
  const description = 'command "feeder:start"';

  test('feeder:start and feeder:stop answer the current prompt only with its ID', () => {
    [checkFeederContinueRequest, checkFeederStopRequest].forEach((checkRequest) => {
      expect(checkRequest(atPrompt, description, 'prompt-b')).toEqual({ allowed: true });
      expect(checkRequest(atPrompt, description, 'prompt-a').reason).toMatch(/prompt it answers is no longer open/);
      expect(checkRequest(atPrompt, description, null).reason).toMatch(/can only be answered from its dialog/);
    });
  });

  test('between prompts nothing answers the sequence', () => {
    [checkFeederContinueRequest, checkFeederStopRequest].forEach((checkRequest) => {
      expect(checkRequest(inSequence, description, 'prompt-b').reason).toMatch(/no prompt of it is waiting/);
    });
  });

  test('outside the sequence feeder:stop keeps its behaviour, and a prompt needs no ID', () => {
    expect(checkFeederStopRequest(paused, 'command "feeder:stop"')).toEqual({ allowed: true });
    expect(checkFeederStopRequest(jobState(), 'command "feeder:stop"')).toEqual({ allowed: true });
    expect(checkFeederContinueRequest({ ...paused, isFeederHeld: true }, description)).toEqual({ allowed: true });
  });

  test('client requests carry the ID as { promptId }', () => {
    const request = (cmd, ...args) => ({ type: 'command', cmd, args });
    const sequenceRules = { ...rules(atPrompt), commandsDuringJob: ['feeder:start', 'feeder:stop'] };

    expect(checkClientRequestDuringJob(request('feeder:start', { promptId: 'prompt-b' }), sequenceRules)).toEqual({ allowed: true });
    expect(checkClientRequestDuringJob(request('feeder:stop', { promptId: 'prompt-b' }), sequenceRules)).toEqual({ allowed: true });
    expect(checkClientRequestDuringJob(request('feeder:start'), sequenceRules).allowed).toBe(false);
    expect(checkClientRequestDuringJob(request('feeder:stop', { promptId: 'prompt-a' }), sequenceRules).allowed).toBe(false);
  });

  test('getPromptId takes a non-empty string only', () => {
    expect(getPromptId({ promptId: 'p' })).toBe('p');
    expect(getPromptId({ promptId: '' })).toBe(null);
    expect(getPromptId({ promptId: 1 })).toBe(null);
    expect(getPromptId(undefined)).toBe(null);
  });

  test('Resume is refused while the sequence runs and after it was aborted', () => {
    const resumeRequest = (state) => checkJobResumeRequest(state, 'command "gcode:resume"');

    expect(resumeRequest(atPrompt).allowed).toBe(false);
    expect(resumeRequest({ ...inSequence, isToolChangeRunning: false })).toEqual({ allowed: true });
    expect(resumeRequest({
      ...inSequence,
      isToolChangeRunning: false,
      toolChangeAbortReason: 'The tool change did not finish: a line failed with error:9.',
    }).reason).toBe('Refused command "gcode:resume": The tool change did not finish: a line failed with error:9. The program cannot resume past the unfinished tool change. Stop the program.');
  });

  test('Continue after the sequence was aborted gives the same reason as Resume', () => {
    const aborted = {
      ...inSequence,
      isToolChangeRunning: false,
      toolChangeAbortReason: 'The tool change did not finish: a line failed with error:9.',
    };
    expect(checkFeederContinueRequest(aborted, 'command "feeder:start"', 'any-id').reason)
      .toBe('Refused command "feeder:start": The tool change did not finish: a line failed with error:9. The program cannot resume past the unfinished tool change. Stop the program.');
  });
});

describe('resume paths in checkClientRequestDuringJob', () => {
  const atM0 = { ...paused, pauseReason: 'M0' };

  test('Resume, its alias, Cycle Start and a raw ~ all get the resume checks', () => {
    ['gcode:resume', 'cyclestart'].forEach((cmd) => {
      expect(check({ type: 'command', cmd, args: [] }, atM0).reason).toMatch(/has not reached the M0 yet/);
    });
    expect(check({ type: 'write', data: '~\n' }, atM0).reason).toMatch(/has not reached the M0 yet/);
    expect(check({ type: 'write', data: '~' }, { ...atM0, hasReachedPausePoint: true })).toEqual({ allowed: true });
  });

  test('feeder:start at a paused job without a feeder prompt is refused', () => {
    expect(check({ type: 'command', cmd: 'feeder:start', args: [] }, paused).reason).toMatch(/no feeder prompt is waiting/);
  });
});

describe('manual intervention at an Ignore-M6 pause', () => {
  const atM6 = jobState({
    reservationPhase: JOB_STREAM_ACTIVE,
    workflowState: WORKFLOW_STATE_PAUSED,
    pauseReason: 'M6',
    hasReachedPausePoint: true,
    manualIntervention: MANUAL_INTERVENTION_OPEN,
    isJogging: false,
  });

  test('accepts line commands, writes and widget G-code once the machine has stopped at the M6', () => {
    expect(check({ type: 'writeln', data: 'G0 X10' }, atM6)).toEqual({ allowed: true });
    expect(check({ type: 'write', data: 'G0 X1\nG0 X2\n' }, atM6)).toEqual({ allowed: true });
    expect(check({ type: 'command', cmd: 'gcode', args: ['M5'] }, atM6)).toEqual({ allowed: true });
    expect(check({ type: 'command', cmd: 'homing' }, atM6)).toEqual({ allowed: true });
  });

  test('still refuses a program change and a Start', () => {
    expect(check({ type: 'command', cmd: 'gcode:load', args: ['b.gcode', 'G0'] }, atM6).allowed).toBe(false);
    expect(check({ type: 'command', cmd: 'gcode:start' }, atM6).allowed).toBe(false);
  });

  test('refuses manual commands before the machine has stopped at the M6, and says so', () => {
    const pending = { ...atM6, hasReachedPausePoint: false, manualIntervention: MANUAL_INTERVENTION_PENDING };

    expect(check({ type: 'writeln', data: 'G0 X10' }, pending).reason).toMatch(/has not stopped there yet/);
  });

  test('takes one request at a time: an unanswered or partial line, or a busy Feeder, refuses the next', () => {
    expect(check({ type: 'writeln', data: 'G0 X10' }, { ...atM6, unansweredManualLines: 1 }).reason).toMatch(/still waiting for the controller's reply/);
    expect(check({ type: 'writeln', data: 'G0 X10' }, { ...atM6, hasPartialManualLine: true }).reason).toMatch(/without a line ending/);
    expect(check({ type: 'command', cmd: 'gcode', args: ['G0 X1'] }, { ...atM6, isFeederIdle: false }).reason).toMatch(/still running in the feeder/);
  });

  test('while a jog runs, accepts only further jog lines', () => {
    const jogging = { ...atM6, isJogging: true };

    expect(check({ type: 'writeln', data: '$J=G91 X1 F500' }, jogging)).toEqual({ allowed: true });
    expect(check({ type: 'command', cmd: 'gcode', args: ['$J=G91 X1 F500\n$J=G91 Y1 F500'] }, jogging)).toEqual({ allowed: true });
    expect(check({ type: 'writeln', data: 'G0 X1' }, jogging).reason).toMatch(/a jog is in progress/);
    expect(check({ type: 'write', data: '$J=G91 X1 F500\nG0 X1\n' }, jogging).reason).toMatch(/a jog is in progress/);
    expect(check({ type: 'command', cmd: 'homing' }, jogging).reason).toMatch(/a jog is in progress/);

    // Job controls and realtime commands stay available
    expect(check({ type: 'command', cmd: 'feedhold' }, jogging)).toEqual({ allowed: true });
    expect(check({ type: 'write', data: '!' }, jogging)).toEqual({ allowed: true });
  });

  test('Resume is refused while a jog may still be running', () => {
    expect(check({ type: 'command', cmd: 'gcode:resume' }, { ...atM6, isJogging: true }).reason).toMatch(/a jog is still running/);
    expect(check({ type: 'command', cmd: 'gcode:resume' }, atM6)).toEqual({ allowed: true });
  });

  test('other pauses stay locked', () => {
    const atM0 = { ...atM6, pauseReason: 'M0', manualIntervention: null };

    expect(check({ type: 'writeln', data: 'G0 X10' }, atM0).allowed).toBe(false);
  });
});

describe('a raw write at the tool change (M6)', () => {
  const atM6 = {
    ...paused,
    pauseReason: 'M6',
    hasReachedPausePoint: true,
    manualIntervention: MANUAL_INTERVENTION_OPEN,
  };
  const check = (request) => checkClientRequestDuringJob(request, rules(atM6));

  test('must end with a line ending, so that no partial line blocks the requests after it', () => {
    expect(check({ type: 'write', data: 'G0 X' }).reason).toMatch(/a write must end with a line ending/);
    expect(check({ type: 'write', data: 'G0 X1\n' })).toEqual({ allowed: true });
    expect(check({ type: 'write', data: 'G0 X1\r\n' })).toEqual({ allowed: true });
    expect(check({ type: 'writeln', data: 'G0 X1' })).toEqual({ allowed: true });
  });
});
