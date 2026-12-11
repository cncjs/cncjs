/* eslint-env jest */
import config from '../../../services/configstore';
import {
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

// Longer than the receive buffer, so the program is not finished when its streamed lines are answered
const LONG_PROGRAM = Array.from({ length: 20 }, () => 'G0 X10').join('\n');

const activeControllers = [];

const setup = (configValues = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => {
    return (Object.prototype.hasOwnProperty.call(configValues, key) ? configValues[key] : defaultValue);
  });
  const { controller, writes } = createController(GrblController);
  clearInterval(controller.queryTimer);
  // As after Grbl's startup message, so a first status report does not start the controller initialization
  controller.ready = true;
  controller.initialized = true;
  controller.sockets.test = { emit: () => {} };
  activeControllers.push(controller);
  return { controller, writes };
};

describe('GrblController jogging at an M6 pause', () => {
  const JOG_STATUS = '<Jog|MPos:1.000,0.000,0.000|FS:500,0>';
  const IDLE_STATUS = '<Idle|MPos:2.000,0.000,0.000|FS:0,0>';

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    while (activeControllers.length > 0) {
      const controller = activeControllers.pop();
      controller.destroy();
    }
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // Starts LONG_PROGRAM, pauses it at a tool change and acknowledges every streamed line
  const pauseAtToolChange = (controller) => {
    controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    controller.workflow.pause({ data: 'M6', msg: 'T2 M6' });
    const { sent } = controller.sender.state;
    for (let i = 0; i < sent; ++i) {
      controller.runner.parse('ok');
    }
  };

  // Answers a status query sent now (later than any line acknowledged so far)
  const reportStatus = (controller, report) => {
    jest.advanceTimersByTime(10);
    controller.actionTime.queryStatusReport = Date.now();
    controller.runner.parse(report);
  };

  const writtenSince = (writes, start) => writes.slice(start).map(write => write.data);

  describe('getClientCommandPolicy', () => {
    test('is paused-jogging while Grbl executes a jog at a tool change', () => {
      const { controller } = setup();
      pauseAtToolChange(controller);

      controller.runner.parse(JOG_STATUS);
      expect(controller.getClientCommandPolicy()).toBe('paused-jogging');

      controller.runner.parse(IDLE_STATUS);
      expect(controller.getClientCommandPolicy()).toBe('allowed');
    });

    test('stays paused-pending while a jog line is unacknowledged', () => {
      const { controller } = setup();
      pauseAtToolChange(controller);
      controller.runner.parse(JOG_STATUS);
      controller.command('gcode', '$J=G91 X1 F500');

      expect(controller.getClientCommandPolicy()).toBe('paused-pending');
    });

    test('stays paused-pending in the Jog state at a pause other than a tool change', () => {
      const { controller } = setup();
      controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
      controller.command('gcode:start');
      controller.command('gcode:pause');
      const { sent } = controller.sender.state;
      for (let i = 0; i < sent; ++i) {
        controller.runner.parse('ok');
      }
      controller.runner.parse(JOG_STATUS);

      expect(controller.getClientCommandPolicy()).toBe('paused-pending');
    });
  });

  describe('resume', () => {
    test('waits until the jog has finished', () => {
      const { controller, writes } = setup();
      pauseAtToolChange(controller);
      controller.runner.parse(JOG_STATUS);

      const start = writes.length;
      controller.command('gcode:resume');
      expect(writtenSince(writes, start)).toEqual([]);
      expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

      reportStatus(controller, JOG_STATUS);
      expect(writtenSince(writes, start)).toEqual([]);

      reportStatus(controller, IDLE_STATUS);
      expect(writtenSince(writes, start)[0]).toBe('~');
      expect(controller.workflow.state).toBe(WORKFLOW_STATE_RUNNING);
    });

    test('waits for an unacknowledged jog line and a status report queried after it', () => {
      const { controller, writes } = setup();
      pauseAtToolChange(controller);
      controller.runner.parse(IDLE_STATUS);
      controller.command('gcode', '$J=G91 X1 F500');

      const start = writes.length;
      controller.command('gcode:resume');

      // The jog is not acknowledged yet: Idle means it has not started
      reportStatus(controller, IDLE_STATUS);
      expect(writtenSince(writes, start)).toEqual([]);

      // Acknowledged; a report queried before that does not count
      controller.runner.parse('ok');
      controller.runner.parse(IDLE_STATUS);
      expect(writtenSince(writes, start)).toEqual([]);

      reportStatus(controller, JOG_STATUS);
      expect(writtenSince(writes, start)).toEqual([]);

      reportStatus(controller, IDLE_STATUS);
      expect(writtenSince(writes, start)[0]).toBe('~');
    });

    test('a pause cancels the wait', () => {
      const { controller, writes } = setup();
      pauseAtToolChange(controller);
      controller.runner.parse(JOG_STATUS);

      const start = writes.length;
      controller.command('gcode:resume');
      controller.command('gcode:pause');
      reportStatus(controller, IDLE_STATUS);

      expect(writtenSince(writes, start)).toEqual(['!']);
      expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);
      expect(controller.resumeRestore).toBeNull();
    });
  });
});
