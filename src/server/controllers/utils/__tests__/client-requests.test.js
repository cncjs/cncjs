/* eslint-env jest */
import { WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED, WORKFLOW_STATE_RUNNING } from '../../../lib/Workflow';
import {
  checkClientRequestDuringJob,
  checkProgramChangeDuringJob,
  describeClientRequest,
} from '../client-requests';

const rules = (workflowState) => ({
  workflowState,
  commandsDuringJob: ['feedhold', 'reset'],
  realtimeCommandsDuringJob: ['?', '!'],
});

describe('describeClientRequest', () => {
  test('names a command and quotes written data', () => {
    expect(describeClientRequest({ type: 'command', cmd: 'homing' })).toBe('command "homing"');
    expect(describeClientRequest({ type: 'writeln', data: 'G0 X1' })).toBe('writeln "G0 X1"');
    expect(describeClientRequest({ type: 'write', data: 'M5\n' })).toBe('write "M5\\n"');
  });
});

describe('checkProgramChangeDuringJob', () => {
  test('allows a change without a job', () => {
    expect(checkProgramChangeDuringJob(WORKFLOW_STATE_IDLE, 'upload "a.gcode"')).toEqual({ allowed: true });
  });

  test.each([WORKFLOW_STATE_RUNNING, WORKFLOW_STATE_PAUSED])('refuses a change while the program is %s', (state) => {
    const result = checkProgramChangeDuringJob(state, 'upload "a.gcode"');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/^Refused upload "a\.gcode": a program is active/);
  });
});

describe('checkClientRequestDuringJob', () => {
  test('allows every request without a job', () => {
    expect(checkClientRequestDuringJob({ type: 'command', cmd: 'homing', args: [] }, rules(WORKFLOW_STATE_IDLE)))
      .toEqual({ allowed: true });
    expect(checkClientRequestDuringJob({ type: 'writeln', data: 'G0 X1' }, rules(WORKFLOW_STATE_IDLE)))
      .toEqual({ allowed: true });
  });

  test('allows the listed commands and the commands without serial writes during a job', () => {
    const running = rules(WORKFLOW_STATE_RUNNING);

    expect(checkClientRequestDuringJob({ type: 'command', cmd: 'feedhold', args: [] }, running).allowed).toBe(true);
    expect(checkClientRequestDuringJob({ type: 'command', cmd: 'autolevel:getProbeState', args: [] }, running).allowed).toBe(true);
  });

  test('refuses any other command during a job', () => {
    const result = checkClientRequestDuringJob({ type: 'command', cmd: 'gcode', args: ['M5'] }, rules(WORKFLOW_STATE_RUNNING));

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('Refused command "gcode": a program is running and the command would run inside it. Pause or stop the program first.');
  });

  test('gives the pause as the reason while the program is paused', () => {
    const result = checkClientRequestDuringJob({ type: 'writeln', data: 'M5' }, rules(WORKFLOW_STATE_PAUSED));

    expect(result.reason).toBe('Refused writeln "M5": the program is paused and the command would change the state it resumes from. Resume or stop the program first.');
  });

  test('allows a write of one listed realtime character with at most one line ending', () => {
    const running = rules(WORKFLOW_STATE_RUNNING);

    ['?', '?\n', '?\r', '?\r\n', '!'].forEach((data) => {
      expect(checkClientRequestDuringJob({ type: 'write', data }, running).allowed).toBe(true);
    });
  });

  test('refuses a write with more than a realtime character, or an unlisted one', () => {
    const running = rules(WORKFLOW_STATE_RUNNING);

    ['?\n\n', '??', '?G0', 'G0 X1\n', '~', '\x91'].forEach((data) => {
      expect(checkClientRequestDuringJob({ type: 'write', data }, running).allowed).toBe(false);
    });
  });

  test.each(['gcode:load', 'gcode:unload', 'macro:load', 'watchdir:load'])('refuses %s with the program change reason', (cmd) => {
    const result = checkClientRequestDuringJob({ type: 'command', cmd, args: [] }, rules(WORKFLOW_STATE_PAUSED));

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/a program is active\. Stop the program before loading or unloading one\.$/);
  });
});
