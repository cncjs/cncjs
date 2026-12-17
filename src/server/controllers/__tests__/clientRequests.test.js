/* eslint-env jest */
import config from '../../services/configstore';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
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
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  const { controller, writes } = createController(ControllerClass);
  clearInterval(controller.queryTimer);
  activeControllers.push(controller);
  return { controller, writes };
};

const command = (cmd, ...args) => ({ type: 'command', cmd, args });

// Loads a program and starts it, so the job reserves the stream
const startJob = (controller) => {
  controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
  controller.command('gcode:start');
};
const writeln = (data) => ({ type: 'writeln', data });
const write = (data) => ({ type: 'write', data });

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe.each([
  ['Grbl', GrblController],
  ['Smoothie', SmoothieController],
  ['Marlin', MarlinController],
  ['TinyG', TinyGController],
])('%s client requests', (name, ControllerClass) => {
  test('every request is allowed without a job', () => {
    const { controller } = setup(ControllerClass);

    expect(controller.checkClientRequest(writeln('G0 X1'))).toEqual({ allowed: true });
    expect(controller.checkClientRequest(command('homing'))).toEqual({ allowed: true });
    expect(controller.checkClientRequest(command('gcode:load', 'a.gcode', 'G0 X1'))).toEqual({ allowed: true });
  });

  test('lines are refused while a program runs and while it is paused', () => {
    const { controller } = setup(ControllerClass);
    startJob(controller);

    expect(controller.checkClientRequest(writeln('M5')).reason).toMatch(/^Refused writeln "M5": a program is running/);
    expect(controller.checkClientRequest(command('gcode', 'M5')).allowed).toBe(false);
    expect(controller.checkClientRequest(command('macro:run', 'id')).allowed).toBe(false);

    controller.command('gcode:pause');

    expect(controller.checkClientRequest(write('M5\n')).reason).toMatch(/^Refused write "M5\\n": the program is paused/);
    expect(controller.checkClientRequest(command('homing')).allowed).toBe(false);
  });

  test('job controls and reset stay available during a job', () => {
    const { controller } = setup(ControllerClass);
    startJob(controller);

    ['feedhold', 'cyclestart', 'gcode:pause', 'gcode:resume', 'gcode:stop', 'reset'].forEach((cmd) => {
      expect(controller.checkClientRequest(command(cmd)).allowed).toBe(true);
    });
  });

  test('the loaded program can be neither replaced nor unloaded during a job', () => {
    const { controller } = setup(ControllerClass);
    startJob(controller);

    expect(controller.checkClientRequest(command('gcode:load', 'b.gcode', 'G0 X2')).allowed).toBe(false);
    expect(controller.checkClientRequest(command('gcode:unload')).allowed).toBe(false);

    // The controller refuses a load from any path, not only a client request
    const callback = jest.fn();
    controller.command('gcode:load', 'b.gcode', 'G0 X2', {}, callback);
    controller.command('gcode:unload');

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0].message).toMatch(/^Refused command "gcode:load": a program is active/);
    expect(controller.sender.state.name).toBe('a.gcode');
  });
});

describe('Grbl realtime commands during a job', () => {
  test('a realtime character with at most one line ending is allowed, anything more is refused', () => {
    const { controller } = setup(GrblController);
    startJob(controller);

    ['?', '?\n', '?\r\n', '!', '\x18', '\x85', '\x91'].forEach((data) => {
      expect(controller.checkClientRequest(write(data)).allowed).toBe(true);
    });
    ['??', '?\n\n', '!G0', '\x91\x91'].forEach((data) => {
      expect(controller.checkClientRequest(write(data)).allowed).toBe(false);
    });
    expect(controller.checkClientRequest(command('feedOverride', 10)).allowed).toBe(true);
    expect(controller.checkClientRequest(command('jogCancel')).allowed).toBe(true);
    expect(controller.checkClientRequest(command('unlock')).allowed).toBe(false);
  });
});

describe('Smoothie during a job', () => {
  test('only status and reset may be written; overrides are lines and are refused', () => {
    const { controller } = setup(SmoothieController);
    startJob(controller);

    expect(controller.checkClientRequest(write('?')).allowed).toBe(true);
    expect(controller.checkClientRequest(write('\x18')).allowed).toBe(true);
    expect(controller.checkClientRequest(write('!')).allowed).toBe(false);
    expect(controller.checkClientRequest(command('feedOverride', 10)).allowed).toBe(false);
    expect(controller.checkClientRequest(command('statusreport')).allowed).toBe(true);
  });

  test('a realtime command goes out without its line ending', () => {
    const { controller, writes } = setup(SmoothieController);

    controller.write('?\n');
    controller.runner.parse('<Idle|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>');
    controller.writeln('?');

    expect(writes.map(({ data }) => data)).toEqual(['?', '?']);
    expect(controller.manualWrites.hasOutstandingWrites()).toBe(false);
  });
});

describe('Marlin during a job', () => {
  test('a write is refused and overrides are refused', () => {
    const { controller } = setup(MarlinController);
    startJob(controller);

    expect(controller.checkClientRequest(write('?')).allowed).toBe(false);
    expect(controller.checkClientRequest(command('feedOverride', 10)).allowed).toBe(false);
  });
});

describe('TinyG during a job', () => {
  test('hold, cycle start and reset may be written; queue flush, job kill, status query and jog cancel are refused', () => {
    const { controller } = setup(TinyGController);
    startJob(controller);

    ['!', '~\n', '\x18'].forEach((data) => {
      expect(controller.checkClientRequest(write(data)).allowed).toBe(true);
    });
    ['%', '\x04'].forEach((data) => {
      expect(controller.checkClientRequest(write(data)).allowed).toBe(false);
    });
    expect(controller.checkClientRequest(command('statusreport')).allowed).toBe(false);
    expect(controller.checkClientRequest(command('jogCancel')).allowed).toBe(false);
  });
});
