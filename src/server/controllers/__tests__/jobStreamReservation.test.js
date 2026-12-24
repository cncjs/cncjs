/* eslint-env jest */
import config from '../../services/configstore';
import taskRunner from '../../services/taskrunner';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
} from '../utils/job-stream-reservation';
import { WRITE_SOURCE_SENDER, WRITE_SOURCE_SERVER } from '../constants';
import { createController } from './helpers/createController';

jest.mock('../../lib/logger', () => {
  const createLogger = () => ({
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    verbose: jest.fn(),
    debug: jest.fn(),
    silly: jest.fn(),
  });
  return {
    __esModule: true,
    default: () => createLogger(),
    getLevel: jest.fn(() => 'info'),
    setLevel: jest.fn(),
  };
});

const activeControllers = [];

const setup = (ControllerClass, { events = [] } = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => ((key === 'events') ? events : defaultValue));
  const { controller, writes } = createController(ControllerClass);
  clearInterval(controller.queryTimer);
  clearInterval(controller.timer?.query);
  // An open, initialized connection: otherwise the first status report runs the asynchronous
  // initController(), which outlives the test and fails once the controller is destroyed
  controller.ready = true;
  controller.initialized = true;
  const reads = [];
  controller.sockets.test = {
    emit: (event, ...args) => {
      if (event === 'serialport:read') {
        reads.push(args[0]);
      }
    },
  };
  activeControllers.push(controller);
  return { controller, writes, reads };
};

const written = (writes) => writes.map(({ data }) => data);
const phaseOf = (controller) => controller.jobStreamReservation.getPhase();
const hook = (event, commands) => ({ event, trigger: 'gcode', enabled: true, commands });
const senderCounters = (controller) => {
  const { sent, received, total } = controller.sender.state;
  return { sent, received, total, queue: [...controller.sender.sp.queue], dataLength: controller.sender.sp.dataLength };
};

// What CNCEngine does with a client's command: the controller's check first, then the command
const clientCommand = (controller, cmd, ...args) => {
  const admission = controller.checkClientRequest({ type: 'command', cmd, args });
  if (admission.allowed) {
    controller.command(cmd, ...args);
  }
  return admission;
};

const GRBL_IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
const GRBL_STARTUP = 'Grbl 1.1h [\'$\' for help]';

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe('Grbl job stream reservation', () => {
  const startJob = (controller, gcode = 'G0 X1\nG0 X2') => {
    controller.command('gcode:load', 'a.gcode', gcode);
    controller.command('gcode:start');
  };

  test('Start is refused, with no side effects, while a manual line is unanswered', () => {
    const { controller, writes } = setup(GrblController);
    controller.command('gcode', 'G4 P1');
    controller.command('gcode:load', 'a.gcode', 'G0 X1');

    controller.command('gcode:start');

    expect(written(writes)).toEqual(['G4 P1\n']);
    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);

    controller.runner.parse('ok');
    controller.command('gcode:start');

    expect(controller.workflow.state).toBe('running');
    expect(phaseOf(controller)).toBe(JOB_STREAM_ACTIVE);
  });

  test('a duplicate Start has no side effects', () => {
    const { controller, writes } = setup(GrblController);
    startJob(controller);
    const writesAfterStart = writes.length;
    const { sent, received } = controller.sender.state;

    controller.command('gcode:start');

    expect(writes).toHaveLength(writesAfterStart);
    expect(controller.sender.state.sent).toBe(sent);
    expect(controller.sender.state.received).toBe(received);
  });

  test('the feeder takes no lines while the job owns the stream, and says so', () => {
    const { controller, writes, reads } = setup(GrblController);
    startJob(controller);

    controller.command('gcode', 'M5');

    expect(written(writes)).not.toContain('M5\n');
    expect(controller.feeder.size()).toBe(0);
    expect(reads.some(line => line.startsWith('Refused command "gcode" (1 line(s))'))).toBe(true);
  });

  test('after Stop the stream stays reserved until the last reply is in and a later report shows Idle', () => {
    const { controller, reads } = setup(GrblController);
    startJob(controller);
    const unanswered = controller.sender.state.sent - controller.sender.state.received;
    expect(unanswered).toBeGreaterThan(1);

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 X0' }).reason)
      .toMatch(/the stopped program is still finishing/);

    // One line still unanswered: Idle is no evidence yet
    for (let i = 0; i < unanswered - 1; ++i) {
      controller.runner.parse('ok');
    }
    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    controller.runner.parse('ok');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
    // The stopped job's replies are neither shown nor taken for manual replies
    expect(reads).not.toContain('ok');

    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(controller.feeder.isLocked()).toBe(false);
    expect(controller.checkJobStart('command "gcode:start"').allowed).toBe(true);
  });

  test('Stop in Hold refuses every cycle start until Grbl confirms a reset', () => {
    const { controller, writes } = setup(GrblController);
    startJob(controller);
    controller.runner.state.status.activeState = 'Hold';
    controller.state = controller.runner.state;

    controller.command('gcode:stop');

    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);
    expect(controller.checkClientRequest({ type: 'write', data: '~' }).allowed).toBe(false);
    expect(controller.checkClientRequest({ type: 'command', cmd: 'cyclestart', args: [] }).allowed).toBe(false);
    expect(controller.checkClientRequest({ type: 'command', cmd: 'gcode:resume', args: [] }).reason)
      .toMatch(/still has moves held in the controller\. Reset the controller/);
    expect(controller.checkClientRequest({ type: 'command', cmd: 'reset', args: [] }).allowed).toBe(true);

    // Sending the reset alone does not end the reservation
    controller.command('reset');
    expect(written(writes)).toContain('\x18');
    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);

    controller.runner.parse(GRBL_STARTUP);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('a reset during a running job stops the program once Grbl confirms it', () => {
    const { controller, reads } = setup(GrblController);
    startJob(controller);

    controller.runner.parse('ALARM:1');
    controller.runner.parse(GRBL_STARTUP);

    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(reads).toContain('Stopped the program: Grbl was reset and discarded its remaining lines.');
  });

  test('the tool-change sequence gets the feeder during the M6 pause, and Resume locks it again', () => {
    const { controller } = setup(GrblController);
    startJob(controller);
    controller.command('gcode:pause');
    const unanswered = controller.sender.state.sent - controller.sender.state.received;
    expect(controller.feeder.isLocked()).toBe(true);

    controller.command('tool:change');
    expect(controller.feeder.isLocked()).toBe(false);

    // Resume waits until the sequence is done: here it is stopped, and its first line answered
    // after the program lines written before it
    controller.command('feeder:stop');
    for (let i = 0; i < unanswered + 1; ++i) {
      controller.runner.parse('ok');
    }

    controller.command('gcode:resume');
    expect(controller.workflow.state).toBe('running');
    expect(controller.feeder.isLocked()).toBe(true);
  });

  test('closing the connection ends the reservation', () => {
    const { controller } = setup(GrblController);
    startJob(controller);
    controller.connection.isOpen = false;

    controller.close(() => {});

    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(controller.feeder.isLocked()).toBe(false);
  });
});

describe('Grbl: a Start that is not allowed has no side effects', () => {
  test('a second Start while the start hook waits for a reply: no second hook, no write, no Feeder reset', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:start', 'G21\nG90')] });
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    const trigger = jest.spyOn(controller.event, 'trigger');

    clientCommand(controller, 'gcode:start');
    expect(phaseOf(controller)).toBe(JOB_STREAM_STARTING);
    expect(trigger.mock.calls.filter(([event]) => event === 'gcode:start')).toHaveLength(1);
    const writesBefore = written(writes);
    const feederBefore = controller.feeder.toJSON();
    const countersBefore = senderCounters(controller);

    // Another client, and the same client again
    expect(clientCommand(controller, 'gcode:start').reason).toMatch(/start hook is still running/);
    controller.command('gcode:start');

    expect(trigger.mock.calls.filter(([event]) => event === 'gcode:start')).toHaveLength(1);
    expect(written(writes)).toEqual(writesBefore);
    expect(controller.feeder.toJSON()).toEqual(feederBefore);
    expect(senderCounters(controller)).toEqual(countersBefore);
    expect(controller.workflow.state).toBe('idle');
  });

  test('Start while the program is paused: no rewind, no write, no change to the Sender', () => {
    const { controller, writes } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2\nG0 X3');
    controller.command('gcode:start');
    controller.runner.parse('ok');
    controller.command('gcode:pause');
    const writesBefore = written(writes);
    const countersBefore = senderCounters(controller);

    expect(clientCommand(controller, 'gcode:start').allowed).toBe(false);
    controller.command('gcode:start');

    expect(written(writes)).toEqual(writesBefore);
    expect(senderCounters(controller)).toEqual(countersBefore);
    expect(controller.workflow.state).toBe('paused');
  });
});

describe('Grbl: system hooks of the start event', () => {
  const systemHook = (commands) => ({ event: 'gcode:start', trigger: 'system', enabled: true, commands });

  // A system hook only spawns a process, which can reach cncjs later at the earliest. Still, the
  // stream is reserved before any hook runs, and whatever the hook would ask for then is refused.
  test.each([
    { name: 'a system hook alone', events: [systemHook('echo start')], phaseAfterStart: JOB_STREAM_ACTIVE },
    { name: 'a system hook and a G-code hook', events: [systemHook('echo start'), hook('gcode:start', 'G21')], phaseAfterStart: JOB_STREAM_STARTING },
  ])('$name: the stream is reserved before the hook runs', ({ events, phaseAfterStart }) => {
    const { controller, writes } = setup(GrblController, { events });
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    const seen = [];
    jest.spyOn(taskRunner, 'run').mockImplementation(() => {
      seen.push({
        phase: phaseOf(controller),
        start: clientCommand(controller, 'gcode:start'),
        load: clientCommand(controller, 'gcode:load', 'b.gcode', 'G0 Y1'),
        line: controller.checkClientRequest({ type: 'writeln', data: 'M3 S1000' }),
      });
      return 'task';
    });

    clientCommand(controller, 'gcode:start');

    expect(seen).toHaveLength(1);
    expect(seen[0].phase).toBe(JOB_STREAM_STARTING);
    expect(seen[0].start.allowed).toBe(false);
    expect(seen[0].load.allowed).toBe(false);
    expect(seen[0].line.allowed).toBe(false);
    expect(phaseOf(controller)).toBe(phaseAfterStart);
    expect(controller.sender.state.name).toBe('a.gcode');
    expect(written(writes)).not.toContain('M3 S1000\n');
  });
});

describe('Grbl: Hold, Stop, reset, and Grbl stays in alarm', () => {
  test('the old job no longer blocks unlock and homing; Feeder lines stay blocked while Grbl is in alarm', () => {
    const { controller, writes } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    controller.command('gcode:start');
    controller.runner.parse('<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>');
    controller.command('gcode:stop');
    controller.command('reset');
    controller.runner.parse(GRBL_STARTUP);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);

    controller.runner.parse('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>');
    expect(controller.runner.isAlarm()).toBe(true);

    // An ordinary Feeder line is not written in alarm (Grbl's existing rule)
    const writesBefore = written(writes);
    expect(clientCommand(controller, 'gcode', 'G0 X5')).toEqual({ allowed: true });
    expect(written(writes)).toEqual(writesBefore);

    // Recovery stays available
    expect(clientCommand(controller, 'unlock')).toEqual({ allowed: true });
    expect(clientCommand(controller, 'homing')).toEqual({ allowed: true });
    expect(written(writes).slice(writesBefore.length)).toEqual(['$X\n', '$H\n']);
  });
});

describe('Marlin job stream reservation', () => {
  test('after Stop the last reply is followed by an M400, and its ok frees the stream', () => {
    const { controller, writes } = setup(MarlinController);
    controller.command('gcode:load', 'a.gcode', 'G0 X0\nG0 Y2');
    controller.command('gcode:start');
    // The serial connection's write filter keeps the last line written; the fake one does not
    controller.history.writeSource = WRITE_SOURCE_SENDER;
    controller.history.writeLine = 'G0 X0';

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
    expect(written(writes)).toEqual(['G0 X0\n']);

    // The stopped program's line is answered: the server writes the motion barrier
    controller.runner.emit('ok', { raw: 'ok' });
    expect(written(writes)).toEqual(['G0 X0\n', 'M400\n']);
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
    expect(controller.checkJobStart('command "gcode:start"').allowed).toBe(false);

    // M400 is answered once the moves have finished
    controller.history.writeSource = WRITE_SOURCE_SERVER;
    controller.history.writeLine = 'M400';
    controller.runner.emit('ok', { raw: 'ok' });
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a restart during a running job stops the program', () => {
    const { controller, reads } = setup(MarlinController);
    controller.command('gcode:load', 'a.gcode', 'G0 X0\nG0 Y2');
    controller.command('gcode:start');

    controller.runner.emit('start', { raw: 'start' });

    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(reads).toContain('Stopped the program: Marlin restarted and discarded its remaining lines.');
  });

  test('Reset halts Marlin: commands are refused until its start message', () => {
    const { controller, writes } = setup(MarlinController);
    controller.command('gcode:load', 'a.gcode', 'G0 X0\nG0 Y2');
    controller.command('gcode:start');

    controller.command('reset');
    expect(written(writes)).toEqual(['G0 X0\n', 'M112\n']);
    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);

    const refusal = controller.checkClientRequest({ type: 'writeln', data: 'G0 X0' });
    expect(refusal.allowed).toBe(false);
    expect(refusal.reason).toMatch(/halted on the reset \(M112\) and answers nothing until it restarts/);
    expect(controller.checkJobStart('command "gcode:start"').allowed).toBe(false);

    controller.runner.emit('start', { raw: 'start' });
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(controller.isHaltedUntilRestart).toBe(false);
    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 X0' })).toEqual({ allowed: true });
  });
});

describe('Smoothie job stream reservation', () => {
  const SMOOTHIE_IDLE = '<Idle|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>';
  const SMOOTHIE_ALARM = '<Alarm|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>';

  const startJob = (controller) => {
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    controller.command('gcode:start');
  };

  test('after Stop the stream stays reserved until every line is answered and a report shows Idle', () => {
    const { controller } = setup(SmoothieController);
    startJob(controller);
    const unanswered = controller.sender.state.sent - controller.sender.state.received;

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    for (let i = 0; i < unanswered; ++i) {
      controller.runner.parse('ok');
    }
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    controller.runner.parse(SMOOTHIE_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('Stop in Hold writes nothing and waits until the halt after a reset discards the moves', () => {
    const { controller, writes } = setup(SmoothieController);
    startJob(controller);
    controller.state = { status: { activeState: 'Hold' } };
    const writesBeforeStop = written(writes);

    controller.command('gcode:stop');

    expect(written(writes)).toEqual(writesBeforeStop);
    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);

    controller.command('reset');
    controller.runner.parse(SMOOTHIE_ALARM);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('a halt during a running job stops the program', () => {
    const { controller, reads } = setup(SmoothieController);
    startJob(controller);

    controller.runner.parse(SMOOTHIE_ALARM);

    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(reads).toContain('Stopped the program: Smoothie halted and discarded its remaining lines.');
  });
});

describe('TinyG job stream reservation', () => {
  test('after Stop the stream stays reserved until the line is answered, the machine stopped and the planner is empty', () => {
    const { controller } = setup(TinyGController);
    controller.command('gcode:load', 'a.nc', 'G21\nG90');
    controller.command('gcode:start');

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    controller.runner.parse('{"qr":28}');
    controller.runner.parse('{"sr":{"stat":3}}');
    // The program line is still unanswered
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    // The program line's response
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    // The response to the queue report request that Stop wrote
    controller.runner.parse('{"r":{"qr":28},"f":[1,0,10]}');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('Stop in Hold waits until the planner is flushed', () => {
    const { controller } = setup(TinyGController);
    controller.command('gcode:load', 'a.nc', 'G21\nG90');
    controller.command('gcode:start');
    controller.runner.parse('{"sr":{"stat":6}}');

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);
    expect(controller.checkClientRequest({ type: 'write', data: '~' }).allowed).toBe(false);

    controller.runner.parse('{"qr":28}');
    expect(phaseOf(controller)).toBe(JOB_STREAM_AWAITING_DISCARD);

    // After the queue flush the machine has stopped with an empty planner
    controller.runner.parse('{"sr":{"stat":3}}');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });
});

describe('Grbl start and stop hooks', () => {
  const PROGRAM = 'G0 X1\nG0 X2';

  test('the start hook runs before the program, which starts once the hook\'s last line is answered', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:start', 'G21\nG90')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);

    controller.command('gcode:start');
    expect(written(writes)).toEqual(['G21\n']);
    expect(phaseOf(controller)).toBe(JOB_STREAM_STARTING);
    expect(controller.workflow.state).toBe('idle');
    // The stream is reserved from Start on, also while the Workflow is still idle
    expect(controller.checkProgramChange('upload "b.gcode"').reason).toMatch(/its start hook is still running/);
    expect(controller.checkClientRequest({ type: 'writeln', data: 'M5' }).allowed).toBe(false);

    controller.runner.parse('ok');
    expect(written(writes)).toEqual(['G21\n', 'G90\n']);
    expect(controller.workflow.state).toBe('idle');

    controller.runner.parse('ok');
    expect(written(writes).slice(0, 3)).toEqual(['G21\n', 'G90\n', 'G0 X1\n']);
    expect(controller.workflow.state).toBe('running');
    expect(phaseOf(controller)).toBe(JOB_STREAM_ACTIVE);
    expect(controller.feeder.isLocked()).toBe(true);
  });

  test('a failing start hook line cancels the start: no further hook line and no program line', () => {
    const { controller, writes, reads } = setup(GrblController, { events: [hook('gcode:start', 'G99\nG90')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    controller.runner.parse('error:20');

    expect(written(writes)).toEqual(['G99\n']);
    expect(reads).toContain('Cancelled the program start: a line of the start hook failed.');
    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).toEqual(['G99\n']);
  });

  test('Stop during the start hook cancels the start; the late hook reply does not start the program', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:start', 'G21\nG90')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    controller.command('gcode:stop');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    controller.runner.parse('ok');
    controller.runner.parse(GRBL_IDLE);

    expect(written(writes)).toEqual(['G21\n']);
    expect(controller.workflow.state).toBe('idle');
    expect(controller.sender.state.sent).toBe(0);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('Reset during the start hook cancels the start', () => {
    const { controller, writes, reads } = setup(GrblController, { events: [hook('gcode:start', 'G21\nG90')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    controller.command('reset');
    controller.runner.parse(GRBL_STARTUP);

    expect(written(writes)).toEqual(['G21\n', '\x18']);
    expect(reads).toContain('Cancelled the program start: the controller is being reset.');
    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
  });

  test('the stop hook runs once the stopped job has released the stream', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:stop', 'M5')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    const unanswered = controller.sender.state.sent - controller.sender.state.received;

    controller.command('gcode:stop');
    expect(written(writes)).not.toContain('M5\n');

    for (let i = 0; i < unanswered; ++i) {
      controller.runner.parse('ok');
    }
    expect(written(writes)).not.toContain('M5\n');

    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).toContain('M5\n');
  });

  // The UI offers Stop only while paused; from a hold, Stop resets Grbl itself (found by clicking
  // through the UI: the stop hook never ran)
  test('Stop in a hold resets Grbl; the stop hook runs once a report shows the machine Idle', () => {
    const { controller, writes, reads } = setup(GrblController, { events: [hook('gcode:stop', 'M5')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    controller.runner.state.status.activeState = 'Hold';
    controller.state = controller.runner.state;

    controller.command('gcode:stop');
    controller.command('reset');
    controller.runner.parse(GRBL_STARTUP);
    expect(written(writes)).not.toContain('M5\n');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);

    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).toContain('M5\n');
    expect(reads).not.toContain('Did not run the stop hook: Grbl was reset.');
  });

  test('Stop in a hold, and Grbl comes back from the reset in Alarm: the stop hook does not run', () => {
    const { controller, writes, reads } = setup(GrblController, { events: [hook('gcode:stop', 'M5')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    controller.runner.state.status.activeState = 'Hold';
    controller.state = controller.runner.state;

    controller.command('gcode:stop');
    controller.command('reset');
    controller.runner.parse(GRBL_STARTUP);
    controller.runner.parse('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>');

    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).not.toContain('M5\n');
    expect(reads).toContain('Did not run the stop hook: Grbl is in alarm.');
  });

  test('Reset during a running job frees the stream at the startup message and runs no stop hook', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:stop', 'M5')] });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    controller.command('reset');
    controller.runner.parse(GRBL_STARTUP);

    expect(controller.workflow.state).toBe('idle');
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).not.toContain('M5\n');
  });

  test('without a job, the stop hook runs at once', () => {
    const { controller, writes } = setup(GrblController, { events: [hook('gcode:stop', 'M5')] });

    controller.command('gcode:stop');

    expect(written(writes)).toEqual(['M5\n']);
  });

  test('Stop discards a tool-change sequence still queued in the feeder', () => {
    const { controller } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    controller.command('gcode:pause');
    controller.command('tool:change');
    expect(controller.feeder.size()).toBeGreaterThan(0);

    controller.command('gcode:stop');

    expect(controller.feeder.size()).toBe(0);
    expect(controller.feeder.isLocked()).toBe(true);
  });
});

describe('Marlin stop hook', () => {
  test('the stop hook runs after the M400 that confirms the stopped job\'s moves, one line at a time', () => {
    const { controller, writes } = setup(MarlinController, { events: [hook('gcode:stop', 'M5\nM107')] });
    controller.command('gcode:load', 'a.gcode', 'G0 X0\nG0 Y2');
    controller.command('gcode:start');
    controller.history.writeSource = WRITE_SOURCE_SENDER;
    controller.history.writeLine = 'G0 X0';

    controller.command('gcode:stop');
    controller.runner.emit('ok', { raw: 'ok' });
    expect(written(writes)).toEqual(['G0 X0\n', 'M400\n']);

    controller.history.writeSource = WRITE_SOURCE_SERVER;
    controller.history.writeLine = 'M400';
    controller.runner.emit('ok', { raw: 'ok' });

    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);
    expect(written(writes)).toEqual(['G0 X0\n', 'M400\n', 'M5\n']);
  });
});

describe('TinyG start hook', () => {
  test('an error in the footer of a start hook line cancels the start before the next hook line', () => {
    const { controller, writes, reads } = setup(TinyGController, { events: [hook('gcode:start', 'G99\nG90')] });
    controller.command('gcode:load', 'a.nc', 'G21\nG90');
    controller.command('gcode:start');
    expect(written(writes)).toEqual(['G99\n']);

    controller.runner.parse('{"r":{},"f":[1,100,4]}');

    expect(written(writes)).toEqual(['G99\n']);
    expect(reads).toContain('Cancelled the program start: a line of the start hook failed.');
    expect(phaseOf(controller)).toBe(JOB_STREAM_SETTLING);
  });

  test('the program starts after the start hook\'s last response', () => {
    const { controller, writes } = setup(TinyGController, { events: [hook('gcode:start', 'G20')] });
    controller.command('gcode:load', 'a.nc', 'G21\nG90');
    controller.command('gcode:start');

    controller.runner.parse('{"r":{},"f":[1,0,4]}');

    expect(written(writes)).toEqual(['G20\n', 'N1G21\n']);
    expect(controller.workflow.state).toBe('running');
  });
});

describe('Grbl parser state polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    // Destroy the controllers while their timers are still the fake ones
    while (activeControllers.length > 0) {
      activeControllers.pop().destroy();
    }
    jest.useRealTimers();
  });

  test('no $G is written while a job owns the stream; polling resumes once the stream is free', () => {
    jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => ((key === 'events') ? [] : defaultValue));
    // The query timer runs on the fake clock
    const { controller, writes } = createController(GrblController);
    activeControllers.push(controller);
    controller.ready = true;
    controller.initialized = true;
    controller.command('gcode:load', 'a.gcode', 'G0 X1');
    controller.command('gcode:start');
    const unanswered = controller.sender.state.sent - controller.sender.state.received;

    jest.advanceTimersByTime(3000);
    expect(written(writes)).not.toContain('$G\n');

    controller.command('gcode:stop');
    for (let i = 0; i < unanswered; ++i) {
      controller.runner.parse('ok');
    }
    controller.runner.parse(GRBL_IDLE);
    expect(phaseOf(controller)).toBe(JOB_STREAM_FREE);

    jest.advanceTimersByTime(1000);
    expect(written(writes)).toContain('$G\n');
  });
});
