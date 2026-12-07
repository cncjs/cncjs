/* eslint-env jest */
import config from '../../../services/configstore';
import {
  WORKFLOW_STATE_IDLE,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING,
} from '../../../lib/Workflow';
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
  const logger = () => createLogger();
  return {
    __esModule: true,
    default: logger,
    getLevel: jest.fn(() => 'info'),
    setLevel: jest.fn(),
  };
});

const SHORT_PROGRAM = 'G0 X0\nG0 Y0\nM30';
const LONG_PROGRAM = Array.from({ length: 20 }, () => 'G0 X10').join('\n');

const activeControllers = [];

const setup = (configValues = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => {
    return (Object.prototype.hasOwnProperty.call(configValues, key) ? configValues[key] : defaultValue);
  });
  const { controller, writes } = createController(GrblController);
  clearInterval(controller.queryTimer);
  // As after Grbl's startup message, so a status report does not start the controller initialization
  controller.ready = true;
  controller.initialized = true;
  controller.sockets.test = { emit: () => {} };
  activeControllers.push(controller);
  return { controller, writes };
};

describe('GrblController spindle restore', () => {
  afterEach(() => {
    while (activeControllers.length > 0) {
      const controller = activeControllers.pop();
      controller.destroy();
    }
    jest.restoreAllMocks();
  });

  describe('getClientCommandRefusalHint', () => {
    test('points to the Spindle widget for a spindle command refused during a feed hold', () => {
      const { controller } = setup();
      controller.runner.state.status.activeState = 'Hold';

      expect(controller.getClientCommandRefusalHint('M5', 'paused-pending')).toMatch(/Spindle widget/);
      expect(controller.getClientCommandRefusalHint('G0 X1\nM03 S1000', 'paused-pending')).toMatch(/Spindle widget/);
    });

    test('adds no hint for other commands, other states or other policies', () => {
      const { controller } = setup();
      controller.runner.state.status.activeState = 'Hold';

      expect(controller.getClientCommandRefusalHint('G0 X1', 'paused-pending')).toBe('');
      expect(controller.getClientCommandRefusalHint('(M5) G4 P1', 'paused-pending')).toBe('');
      expect(controller.getClientCommandRefusalHint('M5', 'running')).toBe('');

      controller.runner.state.status.activeState = 'Idle';
      expect(controller.getClientCommandRefusalHint('M5', 'paused-pending')).toBe('');
    });
  });

  describe('spindle and coolant restore on resume', () => {
    const PARSER_STATE_M3_M8 = '[GC:G0 G54 G17 G21 G90 G94 M3 M8 T0 F0 S12000]';
    const PARSER_STATE_M5_M9 = '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S12000]';

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const setActiveState = (controller, activeState, accessoryState = '') => {
      controller.runner.state.status.activeState = activeState;
      controller.runner.state.status.accessoryState = accessoryState;
      controller.state = controller.runner.state;
    };

    // Starts SHORT_PROGRAM, pauses it and acknowledges every streamed line
    const pauseDrained = (controller) => {
      controller.command('gcode:load', 'test.gcode', SHORT_PROGRAM);
      controller.command('gcode:start');
      controller.command('gcode:pause');
      const { sent } = controller.sender.state;
      for (let i = 0; i < sent; ++i) {
        controller.runner.parse('ok');
      }
    };

    // Answers a parser state query ($G) with the given report
    const replyParserState = (controller, report) => {
      controller.runner.parse(report);
      controller.runner.parse('ok');
    };

    const writtenSince = (writes, start) => writes.slice(start).map(write => write.data);

    // Answers a status query sent now (later than any line answered so far)
    const reportIdle = (controller) => {
      jest.advanceTimersByTime(10);
      controller.actionTime.queryStatusReport = Date.now();
      controller.runner.parse('<Idle|MPos:0.000,0.000,0.000|FS:0,0>');
    };

    describe('feed hold', () => {
      test('releases the spindle stop override and waits for the spin-up delay before cycle start', () => {
        const { controller, writes } = setup({ 'state.controller.spindleSpinUpDelay': 2 });
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');
        setActiveState(controller, 'Hold', '');

        const start = writes.length;
        controller.command('gcode:resume');

        expect(writtenSince(writes, start)).toEqual(['\x9e']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

        jest.advanceTimersByTime(1999);
        expect(writtenSince(writes, start)).toEqual(['\x9e']);

        jest.advanceTimersByTime(1);
        expect(writtenSince(writes, start).slice(0, 2)).toEqual(['\x9e', '~']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_RUNNING);
      });

      test('uses the default spin-up delay of 5 seconds', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');

        const start = writes.length;
        controller.command('gcode:resume');
        jest.advanceTimersByTime(4999);
        expect(writtenSince(writes, start)).toEqual(['\x9e']);
        jest.advanceTimersByTime(1);
        expect(writtenSince(writes, start).slice(0, 2)).toEqual(['\x9e', '~']);
      });

      test('resumes at once when the spindle stop override was toggled back', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');
        controller.command('spindleStopOverride');

        const start = writes.length;
        controller.command('gcode:resume');

        expect(writtenSince(writes, start)[0]).toBe('~');
        expect(writtenSince(writes, start)).not.toContain('\x9e');
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_RUNNING);
      });

      test('resumes at once when Grbl reported the spindle off when it was stopped', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', '');
        controller.command('spindleStopOverride');

        const start = writes.length;
        controller.command('gcode:resume');

        expect(writtenSince(writes, start)[0]).toBe('~');
        expect(writtenSince(writes, start)).not.toContain('\x9e');
      });

      test('ignores a second resume while waiting, and a pause cancels the wait', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');

        const start = writes.length;
        controller.command('gcode:resume');
        controller.command('gcode:resume');
        controller.command('gcode:pause');
        jest.advanceTimersByTime(10000);

        expect(writtenSince(writes, start)).toEqual(['\x9e', '!']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);
      });

      test('ignores the spindle stop override while waiting for the spindle', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');

        const start = writes.length;
        controller.command('gcode:resume');
        controller.command('spindleStopOverride');
        jest.advanceTimersByTime(5000);

        expect(writtenSince(writes, start).slice(0, 2)).toEqual(['\x9e', '~']);
      });

      test('a stop cancels the wait', () => {
        const { controller, writes } = setup();
        controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
        controller.command('gcode:start');
        controller.command('gcode:pause');
        setActiveState(controller, 'Hold', 'S');
        controller.command('spindleStopOverride');
        controller.command('gcode:resume');
        controller.command('gcode:stop');

        const start = writes.length;
        jest.advanceTimersByTime(10000);

        expect(writtenSince(writes, start)).not.toContain('~');
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_IDLE);
      });
    });

    describe('idle at the pause', () => {
      test('restores the program spindle and coolant changed during the pause, dwells, then resumes', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');

        // The program's state at the pause
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);
        expect(controller.pauseState.snapshot).toEqual({ spindle: 'M3', speed: 12000, coolant: ['M8'] });

        // The operator turns spindle and coolant off
        controller.command('gcode', 'M5 M9');
        controller.runner.parse('ok');

        const start = writes.length;
        controller.command('gcode:resume');
        expect(writtenSince(writes, start)).toEqual(['$G\n']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

        replyParserState(controller, PARSER_STATE_M5_M9);
        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n']);

        controller.runner.parse('ok');
        controller.runner.parse('ok');
        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n', 'M8\n', 'G4 P5\n']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

        // The dwell is acknowledged when it ends
        controller.runner.parse('ok');
        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n', 'M8\n', 'G4 P5\n', '~']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_RUNNING);
      });

      test('resumes without restore commands when the spindle and coolant are as the program left them', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);

        // A jog does not change the spindle or coolant
        controller.command('gcode', '$J=G91 X1 F100');
        controller.runner.parse('ok');

        const start = writes.length;
        controller.command('gcode:resume');
        replyParserState(controller, PARSER_STATE_M3_M8);

        expect(writtenSince(writes, start)).toEqual(['$G\n', '~']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_RUNNING);
      });

      test('resumes at once when nothing was sent during the pause', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);

        const start = writes.length;
        controller.command('gcode:resume');

        expect(writtenSince(writes, start)).toEqual(['~']);
      });

      test('takes no snapshot from a parser state queried after the operator sent a line', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');

        controller.command('gcode', 'M5');
        controller.runner.parse('ok');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M5_M9);
        expect(controller.pauseState.snapshot).toBeNull();

        const start = writes.length;
        controller.command('gcode:resume');
        expect(writtenSince(writes, start)).toEqual(['~']);
      });

      test('ignores a parser state reply that predates the last line sent', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);

        // A query is in flight when the operator stops the spindle
        controller.requestParserState();
        controller.command('gcode', 'M5');

        // The resume waits until M5 is answered and a later status report shows Grbl at rest
        const start = writes.length;
        controller.command('gcode:resume');
        expect(writtenSince(writes, start)).toEqual([]);

        // Grbl answers in order: the earlier query (spindle still on), then M5
        replyParserState(controller, PARSER_STATE_M3_M8);
        controller.runner.parse('ok');
        expect(writtenSince(writes, start)).toEqual([]);

        // The stale reply did not settle anything: a new query follows M5
        reportIdle(controller);
        expect(writtenSince(writes, start)).toEqual(['$G\n']);

        replyParserState(controller, PARSER_STATE_M5_M9.replace('M9', 'M8'));
        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n']);
      });

      test('drops unanswered parser state queries when Grbl resets', () => {
        const { controller } = setup();

        // A query is lost in a reset; its stale entry must not be paired with later replies
        controller.requestParserState();
        controller.runner.parse('Grbl 1.1h [\'$\' for help]');
        expect(controller.parserStateQueries).toEqual([]);

        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);
        controller.command('gcode', 'M5 M9');
        controller.runner.parse('ok');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M5_M9);

        expect(controller.pauseState.snapshot).toEqual({ spindle: 'M3', speed: 12000, coolant: ['M8'] });
      });

      test('restores the whole snapshot when no parser state arrives in time', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);
        controller.command('gcode', 'M5');
        controller.runner.parse('ok');

        const start = writes.length;
        controller.command('gcode:resume');
        jest.advanceTimersByTime(3000);

        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n']);
      });

      test('keeps the program paused when a restore command fails', () => {
        const { controller, writes } = setup();
        pauseDrained(controller);
        setActiveState(controller, 'Idle');
        controller.requestParserState();
        replyParserState(controller, PARSER_STATE_M3_M8);
        controller.command('gcode', 'M5');
        controller.runner.parse('ok');

        const start = writes.length;
        controller.command('gcode:resume');
        replyParserState(controller, PARSER_STATE_M5_M9.replace('M9', 'M8'));
        controller.runner.parse('error:20');

        expect(writtenSince(writes, start)).toEqual(['$G\n', 'M3 S12000\n']);
        expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);
        expect(controller.resumeRestore).toBeNull();
      });
    });
  });
});
