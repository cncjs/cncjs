/* eslint-env jest */
import config from '../../../services/configstore';
import { WORKFLOW_STATE_PAUSED } from '../../../lib/Workflow';
import { createController } from '../../__tests__/helpers/createController';
import GrblController from '../GrblController';

jest.mock('../../../lib/logger', () => {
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

const LONG_PROGRAM = Array.from({ length: 20 }, () => 'G0 X10').join('\n');

const activeControllers = [];

const setup = () => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  const { controller, writes } = createController(GrblController);
  clearInterval(controller.queryTimer);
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

describe('GrblController reply accounting', () => {
  afterEach(() => {
    while (activeControllers.length > 0) {
      activeControllers.pop().destroy();
    }
    jest.restoreAllMocks();
  });

  test('a feeder line waits for its ok', () => {
    const { controller } = setup();

    controller.command('gcode', 'G4 P1');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    controller.runner.parse('ok');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a feeder line answered with an error is no longer unanswered', () => {
    const { controller } = setup();

    controller.command('gcode', 'G99');
    controller.runner.parse('error:20');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a raw write counts each line it completes, and a fragment waits for its line ending', () => {
    const { controller } = setup();

    controller.write('G0 X1\nG0 Y1\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(2);

    controller.write('G0 Z');
    expect(controller.manualWrites.hasPartialLine()).toBe(true);

    controller.write('1\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(3);
    expect(controller.manualWrites.hasPartialLine()).toBe(false);
  });

  test('a CRLF ending waits for two replies: Grbl answers the empty line as well', () => {
    const { controller } = setup();

    controller.write('G0 X1\r\n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(2);
  });

  test('realtime commands wait for no reply', () => {
    const { controller } = setup();

    controller.write('?\n');
    controller.command('feedhold');
    controller.command('feedOverride', 10);

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('a client\'s $G waits for the ok that ends its reply', () => {
    const { controller } = setup();

    controller.writeln('$G');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    controller.runner.parse('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
    controller.runner.parse('ok');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('the controller\'s own $G query is not a manual write', () => {
    const { controller } = setup();
    controller.command('gcode', 'G4 P1');

    // The reply to a parser state query the controller sent itself
    controller.runner.parse('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]');
    controller.runner.parse('ok');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
  });

  test('program lines are not manual writes', () => {
    const { controller } = setup();

    controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    controller.runner.parse('ok');

    expect(controller.sender.state.received).toBe(1);
    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('an error after Pause for a program line is credited to the program', () => {
    const { controller, reads } = setup();
    controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    controller.command('gcode:pause');
    expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

    controller.runner.parse('error:20');

    expect(controller.sender.state.received).toBe(1);
    expect(reads).toContain('error:20 (Unsupported command)');
    expect(reads.some(read => /^> .*\(ln=1\)$/.test(read))).toBe(true);
    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('Grbl\'s startup message after a reset forgets unanswered lines', () => {
    const { controller } = setup();
    // A reset of a running connection: the controller was initialized at the first startup message
    controller.ready = true;
    controller.initialized = true;
    controller.write('G0 X1\nG0');

    controller.runner.parse('Grbl 1.1h [\'$\' for help]');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });
});
