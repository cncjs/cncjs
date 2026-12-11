/* eslint-env jest */
import {
  CLIENT_COMMAND_POLICY_ALLOWED,
  CLIENT_COMMAND_POLICY_PAUSED_JOGGING,
  CLIENT_COMMAND_POLICY_PAUSED_LOCKED,
  CLIENT_COMMAND_POLICY_PAUSED_PENDING,
  CLIENT_COMMAND_POLICY_RUNNING,
} from '../../../controllers/utils/client-command-policy';
import {
  screenClientCommand,
  screenClientWrite,
} from '../client-command-guard';

const controllerWith = (policy) => ({
  getClientCommandPolicy: () => policy,
});

const JOB_POLICIES = [
  [CLIENT_COMMAND_POLICY_RUNNING],
  [CLIENT_COMMAND_POLICY_PAUSED_PENDING],
  [CLIENT_COMMAND_POLICY_PAUSED_LOCKED],
];

describe('screenClientCommand', () => {
  test('forwards every command when the policy allows client commands', () => {
    const controller = controllerWith(CLIENT_COMMAND_POLICY_ALLOWED);

    expect(screenClientCommand(controller, 'gcode', ['M5'])).toBeNull();
    expect(screenClientCommand(controller, 'macro:run', ['id', {}])).toBeNull();
  });

  test('forwards every command for a controller without a policy', () => {
    expect(screenClientCommand({}, 'gcode', ['M5'])).toBeNull();
  });

  test.each(JOB_POLICIES)('refuses line commands while the policy is %s', (policy) => {
    const controller = controllerWith(policy);

    expect(screenClientCommand(controller, 'gcode', ['M5'])).toMatch(/^Refused command "gcode": /);
    expect(screenClientCommand(controller, 'macro:run', ['id', {}])).toMatch(/^Refused command "macro:run": /);
    expect(screenClientCommand(controller, 'homing')).toMatch(/^Refused command "homing": /);
  });

  test.each(JOB_POLICIES)('forwards job controls and realtime commands while the policy is %s', (policy) => {
    const controller = controllerWith(policy);

    ['gcode:pause', 'gcode:resume', 'gcode:stop', 'feedhold', 'cyclestart', 'reset', 'feedOverride', 'spindleStopOverride']
      .forEach((cmd) => expect(screenClientCommand(controller, cmd)).toBeNull());
  });

  test('forwards a read-only query sent as gcode at a locked pause', () => {
    expect(screenClientCommand(controllerWith(CLIENT_COMMAND_POLICY_PAUSED_LOCKED), 'gcode', ['$$'])).toBeNull();
  });

  test.each([
    [CLIENT_COMMAND_POLICY_RUNNING],
    [CLIENT_COMMAND_POLICY_PAUSED_PENDING],
  ])('refuses a read-only query sent as gcode while the policy is %s, with a hint', (policy) => {
    const msg = screenClientCommand(controllerWith(policy), 'gcode', ['$$']);

    expect(msg).toMatch(/^Refused command "gcode": /);
    expect(msg).toContain('Settings and parameters can be queried');
  });
});

describe('screenClientWrite', () => {
  test('forwards data unchanged when the policy allows client commands', () => {
    expect(screenClientWrite(controllerWith(CLIENT_COMMAND_POLICY_ALLOWED), 'M5\n', 'write')).toEqual({ data: 'M5\n', realtime: false });
    expect(screenClientWrite(controllerWith(CLIENT_COMMAND_POLICY_ALLOWED), '?\n', 'write')).toEqual({ data: '?\n', realtime: false });
  });

  test.each(JOB_POLICIES)('refuses line commands while the policy is %s', (policy) => {
    const screened = screenClientWrite(controllerWith(policy), 'M5\n', 'write "M5\\n"');

    expect(screened.refused).toMatch(/^Refused write "M5\\n": /);
    expect(screened.data).toBeUndefined();
  });

  test.each(JOB_POLICIES)('forwards realtime commands without their line ending while the policy is %s', (policy) => {
    const controller = controllerWith(policy);

    expect(screenClientWrite(controller, '?\n', 'write')).toEqual({ data: '?', realtime: true });
    expect(screenClientWrite(controller, '!\r\n', 'write')).toEqual({ data: '!', realtime: true });
    expect(screenClientWrite(controller, '\x18', 'write')).toEqual({ data: '\x18', realtime: true });
    expect(screenClientWrite(controller, '\x9e', 'write')).toEqual({ data: '\x9e', realtime: true });
  });

  test('forwards a read-only query at a locked pause', () => {
    expect(screenClientWrite(controllerWith(CLIENT_COMMAND_POLICY_PAUSED_LOCKED), '$$\n', 'write')).toEqual({ data: '$$\n', realtime: false });
    expect(screenClientWrite(controllerWith(CLIENT_COMMAND_POLICY_PAUSED_LOCKED), '$G', 'writeln')).toEqual({ data: '$G', realtime: false });
  });

  test.each([
    [CLIENT_COMMAND_POLICY_RUNNING],
    [CLIENT_COMMAND_POLICY_PAUSED_PENDING],
  ])('refuses a read-only query while the policy is %s, with a hint', (policy) => {
    const screened = screenClientWrite(controllerWith(policy), '$$\n', 'write "$$\\n"');

    expect(screened.refused).toContain('Settings and parameters can be queried');
  });

  test('refuses commands that only look like queries at a locked pause', () => {
    const controller = controllerWith(CLIENT_COMMAND_POLICY_PAUSED_LOCKED);

    expect(screenClientWrite(controller, '$N0=G21\n', 'write').refused).toBeDefined();
    expect(screenClientWrite(controller, '$C\n', 'write').refused).toBeDefined();
  });
});

describe('controller refusal hints', () => {
  const controllerWithHint = (policy) => ({
    getClientCommandPolicy: () => policy,
    getClientCommandRefusalHint: jest.fn((line) => (line.includes('M5') ? 'Use the Spindle widget.' : '')),
  });

  test('appends the controller hint for a refused gcode command', () => {
    const controller = controllerWithHint(CLIENT_COMMAND_POLICY_PAUSED_PENDING);

    expect(screenClientCommand(controller, 'gcode', ['M5'])).toMatch(/ Use the Spindle widget\.$/);
    expect(controller.getClientCommandRefusalHint).toHaveBeenCalledWith('M5', CLIENT_COMMAND_POLICY_PAUSED_PENDING);
  });

  test('appends the controller hint for a refused write', () => {
    const controller = controllerWithHint(CLIENT_COMMAND_POLICY_PAUSED_PENDING);

    expect(screenClientWrite(controller, 'M5\n', 'writeln "M5"').refused).toMatch(/ Use the Spindle widget\.$/);
  });

  test('leaves the message unchanged when the controller has no hint', () => {
    const controller = controllerWithHint(CLIENT_COMMAND_POLICY_PAUSED_PENDING);
    const plain = controllerWith(CLIENT_COMMAND_POLICY_PAUSED_PENDING);

    expect(screenClientCommand(controller, 'gcode', ['G0 X1'])).toBe(screenClientCommand(plain, 'gcode', ['G0 X1']));
    expect(screenClientCommand(controller, 'homing')).toBe(screenClientCommand(plain, 'homing'));
    expect(controller.getClientCommandRefusalHint).toHaveBeenCalledTimes(1);
  });
});

describe('jogging at a tool change', () => {
  const controller = controllerWith(CLIENT_COMMAND_POLICY_PAUSED_JOGGING);

  test('forwards jog commands', () => {
    expect(screenClientCommand(controller, 'gcode', ['$J=G91 X0.1 F2000'])).toBeNull();
    expect(screenClientWrite(controller, '$J=G91 X0.1 F2000\n', 'writeln')).toEqual({ data: '$J=G91 X0.1 F2000\n', realtime: false });
  });

  test('refuses other line commands and macros', () => {
    expect(screenClientCommand(controller, 'gcode', ['G4 P5'])).toMatch(/a jog is in progress/);
    expect(screenClientCommand(controller, 'gcode', ['$J=G91 X1 F500\nG0 X1'])).toMatch(/a jog is in progress/);
    expect(screenClientCommand(controller, 'macro:run', ['id'])).toMatch(/a jog is in progress/);
    expect(screenClientWrite(controller, 'M5\n', 'writeln "M5"').refused).toMatch(/a jog is in progress/);
  });

  test('forwards jog cancel and other realtime commands', () => {
    expect(screenClientCommand(controller, 'jogCancel')).toBeNull();
    expect(screenClientWrite(controller, '\x85', 'write')).toEqual({ data: '\x85', realtime: true });
  });
});
