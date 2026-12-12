/* eslint-env jest */
import config from '../../../services/configstore';
import { WORKFLOW_STATE_PAUSED } from '../../../lib/Workflow';
import { createController } from '../../__tests__/helpers/createController';
import SmoothieController from '../SmoothieController';

const LONG_PROGRAM = Array.from({ length: 20 }, () => 'G0 X10').join('\n');

const activeControllers = [];

const setup = () => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  const { controller, writes } = createController(SmoothieController);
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

describe('SmoothieController reply accounting', () => {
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

  test('a raw write counts each line it completes; a CRLF ending counts once', () => {
    const { controller } = setup();

    controller.write('G0 X1\r\nG0 Y1\n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(2);
  });

  test('a CR alone ends a line', () => {
    const { controller } = setup();

    controller.write('G0 X1\r');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
    expect(controller.manualWrites.hasPartialLine()).toBe(false);
  });

  test('realtime commands wait for no reply', () => {
    const { controller } = setup();

    controller.command('statusreport');
    controller.write('?');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('reset forgets unanswered lines', () => {
    const { controller } = setup();
    controller.write('G0 X1\n');

    controller.command('reset');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('an error after Pause for a program line is credited to the program', () => {
    const { controller, reads } = setup();
    controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    controller.command('gcode:pause');
    expect(controller.workflow.state).toBe(WORKFLOW_STATE_PAUSED);

    controller.runner.parse('error:Unsupported command');

    expect(controller.sender.state.received).toBe(1);
    expect(reads.some(read => /^> .*\(ln=1\)$/.test(read))).toBe(true);
    // Only the pause's own `suspend` line still waits for its ok
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
  });
});
