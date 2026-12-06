/* eslint-env jest */
import {
  WORKFLOW_STATE_IDLE,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING,
} from '../../../lib/Workflow';
import {
  CLIENT_COMMAND_POLICY_ALLOWED,
  CLIENT_COMMAND_POLICY_PAUSED_LOCKED,
  CLIENT_COMMAND_POLICY_PAUSED_PENDING,
  CLIENT_COMMAND_POLICY_RUNNING,
  CLIENT_COMMANDS_ALLOWED_DURING_JOB,
  getClientCommandPolicy,
  getRefusalMessage,
  isPausedProgramPending,
  isReadOnlyQuery,
  toRealtimeCommand,
} from '../client-command-policy';

const pausedDrainedIdle = {
  workflowState: WORKFLOW_STATE_PAUSED,
  machineIdle: true,
  senderState: { sent: 10, received: 10 },
  feederPending: false,
  pauseReason: null,
};

describe('getClientCommandPolicy', () => {
  test('allows client commands while no job is active, whatever the controller state', () => {
    expect(getClientCommandPolicy({
      ...pausedDrainedIdle,
      workflowState: WORKFLOW_STATE_IDLE,
      machineIdle: false,
      senderState: { sent: 10, received: 2 },
      feederPending: true,
    })).toBe(CLIENT_COMMAND_POLICY_ALLOWED);
  });

  test('is running while the workflow is running, whatever the controller state', () => {
    expect(getClientCommandPolicy({
      ...pausedDrainedIdle,
      workflowState: WORKFLOW_STATE_RUNNING,
    })).toBe(CLIENT_COMMAND_POLICY_RUNNING);
  });

  test.each([
    ['the machine is not idle (held or still moving)', { machineIdle: false }],
    ['program lines are unacknowledged', { senderState: { sent: 10, received: 9 } }],
    ['the feeder waits for an acknowledgement', { feederPending: true }],
  ])('is paused-pending while paused and %s', (_, patch) => {
    expect(getClientCommandPolicy({ ...pausedDrainedIdle, ...patch })).toBe(CLIENT_COMMAND_POLICY_PAUSED_PENDING);
  });

  test('stays paused-pending at an M6 pause until the controller is idle and drained', () => {
    expect(getClientCommandPolicy({
      ...pausedDrainedIdle,
      machineIdle: false,
      pauseReason: { data: 'M6' },
    })).toBe(CLIENT_COMMAND_POLICY_PAUSED_PENDING);
  });

  test.each([
    ['an operator pause', null],
    ['an M0 pause', { data: 'M0' }],
    ['an M1 pause', { data: 'M1' }],
    ['an error pause', { err: 'error:33' }],
  ])('is paused-locked at %s once the controller is idle and drained', (_, pauseReason) => {
    expect(getClientCommandPolicy({ ...pausedDrainedIdle, pauseReason })).toBe(CLIENT_COMMAND_POLICY_PAUSED_LOCKED);
  });

  test('allows client commands at an M6 pause once the controller is idle and drained', () => {
    expect(getClientCommandPolicy({
      ...pausedDrainedIdle,
      pauseReason: { data: 'M6', msg: 'T2 M6' },
    })).toBe(CLIENT_COMMAND_POLICY_ALLOWED);
  });

  test('treats a missing sender state as drained', () => {
    expect(getClientCommandPolicy({ ...pausedDrainedIdle, senderState: undefined })).toBe(CLIENT_COMMAND_POLICY_PAUSED_LOCKED);
  });
});

describe('isPausedProgramPending', () => {
  test('is true only for the paused-pending policy', () => {
    expect(isPausedProgramPending({ ...pausedDrainedIdle, machineIdle: false })).toBe(true);
    expect(isPausedProgramPending(pausedDrainedIdle)).toBe(false);
    expect(isPausedProgramPending({ ...pausedDrainedIdle, workflowState: WORKFLOW_STATE_RUNNING })).toBe(false);
    expect(isPausedProgramPending({ ...pausedDrainedIdle, workflowState: WORKFLOW_STATE_IDLE })).toBe(false);
  });
});

describe('toRealtimeCommand', () => {
  test.each([
    ['~', '~'],
    ['!', '!'],
    ['?', '?'],
    ['\x18', '\x18'],
    ['%', '%'],
    ['\x85', '\x85'],
    ['\x9e', '\x9e'],
    ['?\n', '?'],
    ['!\r\n', '!'],
  ])('returns the realtime command of %j', (data, expected) => {
    expect(toRealtimeCommand(data)).toBe(expected);
  });

  test.each([
    ['M5'],
    ['M5\n'],
    ['G'],
    ['G\n'],
    ['\n'],
    ['!~'],
    ['?\n\n'],
    [''],
    [null],
    [undefined],
    [0x9e],
  ])('returns null for %j', (data) => {
    expect(toRealtimeCommand(data)).toBeNull();
  });
});

describe('isReadOnlyQuery', () => {
  test.each([
    ['$$'],
    ['$#'],
    ['$G'],
    ['$I'],
    ['$N'],
    ['$$\n'],
    [' $G \r\n'],
  ])('accepts %j', (data) => {
    expect(isReadOnlyQuery(data)).toBe(true);
  });

  test.each([
    ['$N0=G21'],
    ['$C'],
    ['$X'],
    ['$H'],
    ['$J=G91 X1 F100'],
    ['$$ M5'],
    ['G0 X0'],
    [''],
    [null],
  ])('rejects %j', (data) => {
    expect(isReadOnlyQuery(data)).toBe(false);
  });
});

describe('getRefusalMessage', () => {
  test.each([
    [CLIENT_COMMAND_POLICY_RUNNING, 'a program is running'],
    [CLIENT_COMMAND_POLICY_PAUSED_PENDING, 'the controller still holds part of it'],
    [CLIENT_COMMAND_POLICY_PAUSED_LOCKED, 'change the state'],
  ])('explains the %s policy', (policy, reason) => {
    const msg = getRefusalMessage('writeln "M5"', policy);

    expect(msg).toMatch(/^Refused writeln "M5": /);
    expect(msg).toContain(reason);
    expect(msg).not.toContain('Settings and parameters');
  });

  test('adds a hint for read-only queries', () => {
    expect(getRefusalMessage('write "$$\\n"', CLIENT_COMMAND_POLICY_RUNNING, true)).toContain('Settings and parameters can be queried');
  });
});

describe('CLIENT_COMMANDS_ALLOWED_DURING_JOB', () => {
  test.each([
    ['gcode'],
    ['macro:run'],
    ['feeder:feed'],
    ['homing'],
    ['unlock'],
    ['sleep'],
    ['lasertest:on'],
    ['lasertest:off'],
    ['tool:change'],
    ['autolevel:start'],
    ['gcode:start'],
  ])('does not allow %s, which sends line commands', (cmd) => {
    expect(CLIENT_COMMANDS_ALLOWED_DURING_JOB).not.toContain(cmd);
  });

  test.each([
    ['gcode:pause'],
    ['gcode:resume'],
    ['gcode:stop'],
    ['feedhold'],
    ['cyclestart'],
    ['reset'],
    ['spindleStopOverride'],
    ['feeder:start'],
  ])('allows %s', (cmd) => {
    expect(CLIENT_COMMANDS_ALLOWED_DURING_JOB).toContain(cmd);
  });
});
