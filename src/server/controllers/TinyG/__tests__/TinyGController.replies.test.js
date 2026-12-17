/* eslint-env jest */
import config from '../../../services/configstore';
import { createController } from '../../__tests__/helpers/createController';
import TinyGController from '../TinyGController';

const activeControllers = [];

const setup = () => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  const { controller, writes } = createController(TinyGController);
  clearInterval(controller.queryTimer);
  activeControllers.push(controller);
  return { controller, writes };
};

const RESPONSE = '{"r":{},"f":[1,0,8]}';

describe('TinyGController reply accounting', () => {
  afterEach(() => {
    while (activeControllers.length > 0) {
      activeControllers.pop().destroy();
    }
    jest.restoreAllMocks();
  });

  test('a feeder line waits for its response', () => {
    const { controller } = setup();

    controller.command('gcode', 'G4 P1');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    controller.runner.parse(RESPONSE);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('a JSON line written by the controller waits for its response', () => {
    const { controller } = setup();

    controller.command('statusreport');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    // The runner emits the response as a status report ('sr'), not as 'r'
    controller.runner.parse('{"r":{"sr":{"stat":3}},"f":[1,0,10]}');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('single-character commands get no response', () => {
    const { controller } = setup();

    controller.writeln('!');
    controller.writeln('~');
    controller.writeln('%');
    controller.write('\x18');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('a raw write counts its lines, not its empty lines', () => {
    const { controller } = setup();

    controller.write('G0 X1\r\nG0 Y1\n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(2);
  });

  test('reset forgets unanswered lines', () => {
    const { controller } = setup();
    controller.write('G0 X1\n');

    controller.command('reset');

    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });

  test('the response to the queue report request written during the job is not taken for a program line\'s', () => {
    const { controller } = setup();
    controller.command('gcode:load', 'test.nc', 'G21\nG90');
    controller.command('gcode:start');

    // Cycle start during the job writes ~ and a queue report request
    controller.command('cyclestart');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    controller.runner.parse('{"r":{"qr":28},"f":[1,0,10]}');

    expect(controller.sender.state.received).toBe(0);
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    // The program line's response still advances the program
    controller.runner.parse(RESPONSE);
    expect(controller.sender.state.received).toBe(1);
  });
});
