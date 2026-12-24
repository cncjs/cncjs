/* eslint-env jest */
import config from '../../../services/configstore';
import { createController } from '../../__tests__/helpers/createController';
import { WRITE_SOURCE_SENDER, WRITE_SOURCE_SERVER } from '../../constants';
import MarlinController from '../MarlinController';

const activeControllers = [];

const setup = () => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  const { controller, writes } = createController(MarlinController);
  clearInterval(controller.queryTimer);
  activeControllers.push(controller);
  return { controller, writes };
};

describe('MarlinController reply accounting', () => {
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

  test('a raw write with two lines waits for two oks; empty and comment-only lines get none', () => {
    const { controller } = setup();

    controller.write('G0 X1\r\n; note\n\nG0 Y1\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(2);

    // Marlin's write history keeps only the last line, so the second ok has no source
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a line of spaces waits for its ok; Marlin answers it with "Unknown command"', () => {
    const { controller } = setup();

    controller.write('   \n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
  });

  test('an ok for a program line or for the controller\'s own query is not a manual reply', () => {
    const { controller } = setup();
    controller.write('G0 X1\n');

    controller.history.writeSource = WRITE_SOURCE_SENDER;
    controller.runner.parse('ok');
    controller.history.writeSource = WRITE_SOURCE_SERVER;
    controller.runner.parse('ok');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
  });

  test('Marlin\'s start message forgets unanswered lines', () => {
    const { controller } = setup();
    controller.write('G0 X1\n');

    controller.runner.parse('start');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });
});
