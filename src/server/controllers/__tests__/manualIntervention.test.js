/* eslint-env jest */
import config from '../../services/configstore';
import {
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  WRITE_SOURCE_SENDER,
  WRITE_SOURCE_SERVER,
} from '../constants';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import { M6_HANDOFF_SETTLED } from '../utils/job-stream-reservation';
import { answerParserStateQueries, createController } from './helpers/createController';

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

const setup = (ControllerClass, { toolChangePolicy = TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS } = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => {
    if (key === 'events') {
      return [];
    }
    if (key === 'tool.toolChangePolicy') {
      return toolChangePolicy;
    }
    return defaultValue;
  });
  const { controller, writes } = createController(ControllerClass);
  answerParserStateQueries(controller);
  clearInterval(controller.queryTimer);
  clearInterval(controller.timer?.query);
  // An initialized connection: the first status report would otherwise run initController()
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

// What CNCEngine does with a client's writeln: the controller's check first, then the write
const clientWriteln = (controller, data) => {
  const admission = controller.checkClientRequest({ type: 'writeln', data });
  if (admission.allowed) {
    controller.writeln(data);
  }
  return admission;
};

// What CNCEngine does with a client's command: the controller's check first, then the command
const clientCommand = (controller, cmd, ...args) => {
  const admission = controller.checkClientRequest({ type: 'command', cmd, args });
  if (admission.allowed) {
    controller.command(cmd, ...args);
  }
  return admission;
};

const senderCounters = (controller) => {
  const { sent, received, total } = controller.sender.state;
  return { sent, received, total, queue: [...controller.sender.sp.queue], dataLength: controller.sender.sp.dataLength };
};

const PROGRAM = 'G0 X1\nM6 T2\nG0 X2';
const STOPPED_AT_M6 = 'The machine has stopped at the tool change (M6). Manual commands are accepted, one at a time, until you resume the program.';

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe('Grbl: manual intervention at an Ignore-M6 pause', () => {
  const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
  const JOG = '<Jog|MPos:0.000,0.000,0.000|FS:500,0>';

  // Runs the program to the M6 and settles the handoff: the last program reply, then the Idle
  // report to the query written after it
  const stopAtM6 = (controller) => {
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.jobStreamReservation.getHandoffPhase()).toBe(M6_HANDOFF_SETTLED);
  };

  test('client lines are refused until the machine has stopped at the M6', () => {
    const { controller } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    expect(clientWriteln(controller, 'G0 Z10').reason).toMatch(/has not stopped there yet/);
  });

  test('once it has: the Console says so, the Feeder is open, and lines are taken one at a time', () => {
    const { controller, writes, reads } = setup(GrblController);
    stopAtM6(controller);
    expect(reads).toContain(STOPPED_AT_M6);
    expect(controller.feeder.isLocked()).toBe(false);

    expect(clientWriteln(controller, 'G0 Z10')).toEqual({ allowed: true });
    expect(written(writes)).toContain('G0 Z10\n');

    // The previous line is unanswered
    expect(clientWriteln(controller, 'G0 Z20').reason).toMatch(/still waiting for the controller's reply/);

    controller.runner.parse('ok');
    expect(clientWriteln(controller, 'G0 Z20')).toEqual({ allowed: true });
  });

  // The Axes widget's jog: G91, the move and G90. Sent as three requests, the second and third
  // were refused while G91 was unanswered, and the controller stayed in relative mode.
  test('a widget jog sent as one request runs all its lines, so G90 follows the move', () => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);
    const before = writes.length;

    expect(clientCommand(controller, 'gcode', ['G91', 'G0 X1', 'G90'])).toEqual({ allowed: true });
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse('ok');

    expect(written(writes.slice(before)).filter((data) => data !== '?')).toEqual(['G91\n', 'G0 X1\n', 'G90\n']);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a jog sent as separate requests: the move and G90 are refused while G91 is unanswered', () => {
    const { controller } = setup(GrblController);
    stopAtM6(controller);

    expect(clientCommand(controller, 'gcode', 'G91')).toEqual({ allowed: true });
    expect(clientCommand(controller, 'gcode', 'G0 X1').reason).toMatch(/still waiting for the controller's reply/);
    expect(clientCommand(controller, 'gcode', 'G90').reason).toMatch(/still waiting for the controller's reply/);
  });

  test('while a jog runs, only further jog lines pass, each after the previous one is answered', () => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);

    expect(clientWriteln(controller, '$J=G91 X1 F500')).toEqual({ allowed: true });
    controller.runner.parse('ok');
    controller.runner.parse(JOG);

    expect(clientWriteln(controller, 'G0 X1').reason).toMatch(/a jog is in progress/);
    expect(clientWriteln(controller, '$J=G91 X1 F500')).toEqual({ allowed: true });
    expect(clientWriteln(controller, '$J=G91 X1 F500').reason).toMatch(/still waiting for the controller's reply/);
    expect(written(writes).filter((line) => line.startsWith('$J='))).toHaveLength(2);
  });

  test('Resume is refused until a status report asked for after the last jog shows it has ended', () => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);
    clientWriteln(controller, '$J=G91 X1 F500');

    // A query written before the jog's reply: its Idle report proves nothing
    controller.queryStatusReport();
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.checkJobResume('command "gcode:resume"').reason).toMatch(/a jog is still running/);

    // The jog runs, then has ended
    controller.queryStatusReport();
    controller.runner.parse(JOG);
    expect(controller.checkJobResume('command "gcode:resume"').reason).toMatch(/a jog is still running/);
    controller.queryStatusReport();
    controller.runner.parse(IDLE);
    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });

    controller.command('gcode:resume');
    expect(controller.workflow.state).toBe('running');
    expect(written(writes)).toContain('G0 X2\n');

    // The job owns the stream again
    expect(controller.feeder.isLocked()).toBe(true);
    expect(clientWriteln(controller, 'G0 Z10').allowed).toBe(false);
  });

  test('built-in tool change: the sequence owns the Feeder, client lines stay refused', () => {
    const { controller, reads } = setup(GrblController, { toolChangePolicy: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS });
    stopAtM6(controller);

    expect(reads).not.toContain(STOPPED_AT_M6);
    expect(clientWriteln(controller, 'G0 Z10').allowed).toBe(false);
  });

  test('Stop ends manual intervention', () => {
    const { controller } = setup(GrblController);
    stopAtM6(controller);

    controller.command('gcode:stop');

    expect(clientWriteln(controller, 'G0 Z10').allowed).toBe(false);
  });

  // #1101 §10: a manual line still waits for its reply when another client asks for Resume
  test.each([
    'ok',
    'error:20',
  ])('a manual line is unanswered: Resume writes nothing, the late %s goes to the manual line, a retry resumes', (reply) => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);
    expect(clientWriteln(controller, 'G0 Z10')).toEqual({ allowed: true });
    const writesBefore = written(writes);
    const countersBefore = senderCounters(controller);

    expect(clientCommand(controller, 'gcode:resume').reason).toMatch(/still waiting for the controller's reply/);
    expect(clientCommand(controller, 'cyclestart').allowed).toBe(false);
    expect(controller.checkClientRequest({ type: 'write', data: '~' }).allowed).toBe(false);
    expect(written(writes)).toEqual(writesBefore);

    // The reply belongs to the manual line: the program's counters do not move
    controller.runner.parse(reply);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
    expect(senderCounters(controller)).toEqual(countersBefore);
    expect(controller.workflow.state).toBe('paused');

    // The retry; gcode:load ends every program with a %wait (G4 P0.5)
    expect(clientCommand(controller, 'gcode:resume')).toEqual({ allowed: true });
    expect(written(writes).slice(writesBefore.length)).toEqual(['~', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');
  });

  test('a raw write without a line ending is refused before anything is written; the whole line is accepted', () => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);
    const writesBefore = written(writes);

    const partial = controller.checkClientRequest({ type: 'write', data: 'G0 X' });
    expect(partial.reason).toMatch(/at the tool change \(M6\) a write must end with a line ending/);
    expect(written(writes)).toEqual(writesBefore);
    expect(controller.getJobState().hasPartialManualLine).toBe(false);

    // writeln adds the line ending; a write may end with LF, CR or CRLF
    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 X1' })).toEqual({ allowed: true });
    expect(controller.checkClientRequest({ type: 'write', data: 'G0 X1\r' })).toEqual({ allowed: true });
    const admission = controller.checkClientRequest({ type: 'write', data: 'G0 X1\n' });
    expect(admission).toEqual({ allowed: true });
    controller.write('G0 X1\n');
    controller.runner.parse('ok');
    expect(clientCommand(controller, 'gcode:resume')).toEqual({ allowed: true });
  });

  test('a reset while manual intervention is open ends it; the next job gets its own replies', () => {
    const { controller, writes } = setup(GrblController);
    stopAtM6(controller);
    expect(clientWriteln(controller, 'G0 Z10')).toEqual({ allowed: true });

    expect(clientCommand(controller, 'reset')).toEqual({ allowed: true });
    expect(written(writes)).toContain('\x18');
    expect(controller.jobStreamReservation.getManualIntervention()).toBe(null);
    expect(controller.feeder.isLocked()).toBe(true);
    expect(clientWriteln(controller, 'G0 Z20').allowed).toBe(false);

    // Grbl's startup message confirms the reset: the unanswered manual line is gone with it
    controller.runner.parse('Grbl 1.1h [\'$\' for help]');
    expect(controller.jobStreamReservation.getPhase()).toBe('free');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    // A new job: its first reply is the program's
    controller.command('gcode:start');
    expect(controller.jobStreamReservation.getPhase()).toBe('active');
    controller.runner.parse('ok');
    expect(controller.sender.state.received).toBe(1);
  });
});

describe('Marlin: manual intervention at an Ignore-M6 pause', () => {
  const answer = (controller, writeSource, writeLine) => {
    controller.history.writeSource = writeSource;
    controller.history.writeLine = writeLine;
    controller.runner.emit('ok', { raw: 'ok' });
  };

  test('opens after the motion barrier; the Feeder takes widget G-code', () => {
    const { controller, writes, reads } = setup(MarlinController);
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    answer(controller, WRITE_SOURCE_SENDER, 'G0 X1');
    answer(controller, WRITE_SOURCE_SENDER, '(M6) T2');
    expect(clientWriteln(controller, 'G0 Z10').reason).toMatch(/has not stopped there yet/);

    answer(controller, WRITE_SOURCE_SERVER, 'M400');
    expect(reads).toContain(STOPPED_AT_M6);
    expect(clientWriteln(controller, 'G0 Z10')).toEqual({ allowed: true });
    expect(written(writes)).toContain('G0 Z10\n');
  });
});
