/* eslint-env jest */
import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED, WORKFLOW_STATE_RUNNING } from '../../../lib/Workflow';
import {
  checkClientRequestDuringJob,
  checkJobStartRequest,
  checkProgramChangeDuringJob,
  describeClientRequest,
} from '../client-requests';
import {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
} from '../job-stream-reservation';

const jobState = (overrides = {}) => ({
  reservationPhase: JOB_STREAM_FREE,
  workflowState: WORKFLOW_STATE_IDLE,
  isProgramLoaded: true,
  isFeederIdle: true,
  unansweredManualLines: 0,
  hasPartialManualLine: false,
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
    expect(result.reason).toBe('Refused command "gcode": a program is running and the command would run inside it. Pause or stop the program first.');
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
