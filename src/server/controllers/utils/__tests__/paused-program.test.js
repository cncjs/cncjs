/* eslint-env jest */
import {
  WORKFLOW_STATE_IDLE,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING,
} from '../../../lib/Workflow';
import {
  CLIENT_COMMANDS_ALLOWED_WHILE_PAUSED,
  isPausedProgramPending,
  isRealtimeWrite,
} from '../paused-program';

const pausedDrainedIdle = {
  workflowState: WORKFLOW_STATE_PAUSED,
  machineIdle: true,
  senderState: { sent: 10, received: 10 },
  feederPending: false,
};

describe('isPausedProgramPending', () => {
  test.each([
    [WORKFLOW_STATE_IDLE],
    [WORKFLOW_STATE_RUNNING],
  ])('is false when the workflow is %s', (workflowState) => {
    expect(isPausedProgramPending({
      ...pausedDrainedIdle,
      workflowState,
      machineIdle: false,
      senderState: { sent: 10, received: 2 },
      feederPending: true,
    })).toBe(false);
  });

  test('is false when paused, the machine is idle, the sender is drained and the feeder is free', () => {
    expect(isPausedProgramPending(pausedDrainedIdle)).toBe(false);
  });

  test('is true when paused and the machine is not idle (held or still moving)', () => {
    expect(isPausedProgramPending({ ...pausedDrainedIdle, machineIdle: false })).toBe(true);
  });

  test('is true when paused and program lines are still unacknowledged', () => {
    expect(isPausedProgramPending({ ...pausedDrainedIdle, senderState: { sent: 10, received: 9 } })).toBe(true);
  });

  test('is true when paused and the feeder waits for an acknowledgement', () => {
    expect(isPausedProgramPending({ ...pausedDrainedIdle, feederPending: true })).toBe(true);
  });

  test('treats a missing sender state as drained', () => {
    expect(isPausedProgramPending({ ...pausedDrainedIdle, senderState: undefined })).toBe(false);
  });
});

describe('isRealtimeWrite', () => {
  test.each([
    ['~'],
    ['!'],
    ['?'],
    ['\x18'],
    ['%'],
    ['\x85'],
    ['\x9e'],
  ])('accepts the single realtime byte %j', (data) => {
    expect(isRealtimeWrite(data)).toBe(true);
  });

  test.each([
    ['M5'],
    ['M5\n'],
    ['G'],
    ['\n'],
    ['!~'],
    [''],
    [null],
    [undefined],
    [0x9e],
  ])('rejects %j', (data) => {
    expect(isRealtimeWrite(data)).toBe(false);
  });
});

describe('CLIENT_COMMANDS_ALLOWED_WHILE_PAUSED', () => {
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
    expect(CLIENT_COMMANDS_ALLOWED_WHILE_PAUSED).not.toContain(cmd);
  });

  test.each([
    ['gcode:resume'],
    ['gcode:stop'],
    ['feedhold'],
    ['cyclestart'],
    ['reset'],
    ['spindleStopOverride'],
    ['feeder:start'],
  ])('allows %s', (cmd) => {
    expect(CLIENT_COMMANDS_ALLOWED_WHILE_PAUSED).toContain(cmd);
  });
});
