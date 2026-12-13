/* eslint-env jest */
import config from '../../services/configstore';
import GrblController from '../Grbl/GrblController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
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

const setup = (ControllerClass) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => ((key === 'events') ? [] : defaultValue));
  const { controller, writes } = createController(ControllerClass);
  clearInterval(controller.queryTimer);
  clearInterval(controller.timer?.query);
  // An initialized connection: the first status report would otherwise run initController()
  controller.ready = true;
  controller.initialized = true;
  activeControllers.push(controller);
  return { controller, writes };
};

const written = (writes) => writes.map(({ data }) => data);

const GRBL_RUN = '<Run|MPos:0.000,0.000,0.000|FS:500,0>';
const GRBL_HOLD = '<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>';
const GRBL_IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe('Grbl: resume at an M0', () => {
  // The M0 fits into the receive buffer: it is written, and Grbl holds once it gets there
  const startToTransmittedM0 = (controller) => {
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nM0\nG0 X2');
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');
  };

  test('Resume is refused while Grbl still runs the lines before the M0, and allowed once it holds there', () => {
    const { controller, writes } = setup(GrblController);
    startToTransmittedM0(controller);
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);

    controller.runner.parse(GRBL_RUN);
    expect(controller.checkJobResume('command "gcode:resume"').reason).toMatch(/has not reached the M0 yet/);

    controller.command('gcode:resume');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);
    expect(controller.workflow.state).toBe('paused');

    // Grbl answers the M0 once it holds there
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);

    controller.command('gcode:resume');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n', '~', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');
  });

  test('a raw ~ and Cycle Start at the paused job are its Resume: refused early, and they resume the workflow', () => {
    const { controller, writes } = setup(GrblController);
    startToTransmittedM0(controller);
    controller.runner.parse(GRBL_RUN);

    controller.write('~');
    controller.command('cyclestart');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);

    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);

    controller.write('~\n');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n', '~', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');
  });

  test('an M0 held back by a full receive buffer is reached once every line is answered and Grbl is Idle', () => {
    const { controller } = setup(GrblController);
    const program = [...Array.from({ length: 17 }, () => 'G0 X10'), 'M0', 'G0 X20'].join('\n');
    controller.command('gcode:load', 'a.gcode', program);
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');
    expect(controller.sender.state.sent).toBe(17);

    controller.runner.parse(GRBL_IDLE);
    expect(controller.checkJobResume('command "gcode:resume"').allowed).toBe(false);

    for (let i = 0; i < 17; ++i) {
      controller.runner.parse('ok');
    }
    controller.runner.parse(GRBL_IDLE);
    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });
  });

  test('feeder:start at the paused job without a feeder prompt writes nothing', () => {
    const { controller, writes } = setup(GrblController);
    startToTransmittedM0(controller);
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);

    controller.command('feeder:start');

    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);
    expect(controller.workflow.state).toBe('paused');
  });

  test('a pause by the operator can be resumed while program lines are still buffered', () => {
    const { controller, writes } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    controller.command('gcode:start');
    controller.command('gcode:pause');
    controller.runner.parse(GRBL_HOLD);

    controller.command('gcode:resume');

    expect(written(writes)).toContain('~');
    expect(controller.workflow.state).toBe('running');
  });
});

describe('Cycle Start at a paused job on Smoothie and TinyG', () => {
  test('Smoothie: Cycle Start before the M0 is reached writes no resume line', () => {
    const { controller, writes } = setup(SmoothieController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nM0\nG0 X2');
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');
    const writesAtPause = written(writes);

    controller.command('cyclestart');

    expect(written(writes)).toEqual(writesAtPause);
    expect(controller.workflow.state).toBe('paused');
  });

  test('TinyG: a raw ~ before the M0 is reached writes nothing', () => {
    const { controller, writes } = setup(TinyGController);
    controller.command('gcode:load', 'a.nc', 'M0\nG0X2');
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');
    const writesAtPause = written(writes);

    controller.write('~\n');

    expect(written(writes)).toEqual(writesAtPause);
    expect(controller.workflow.state).toBe('paused');
  });
});
