/* eslint-env jest */
import config from '../../services/configstore';
import { WRITE_SOURCE_SENDER } from '../constants';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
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

const setup = (ControllerClass) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => ((key === 'events') ? [] : defaultValue));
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

// What CNCEngine does with a client's command: the controller's check first, then the command
const clientCommand = (controller, cmd, ...args) => {
  const admission = controller.checkClientRequest({ type: 'command', cmd, args });
  if (admission.allowed) {
    controller.command(cmd, ...args);
  }
  return admission;
};

const GRBL_RUN = '<Run|MPos:0.000,0.000,0.000|FS:500,0>';
const GRBL_HOLD = '<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>';
const GRBL_IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
const GRBL_STARTUP = 'Grbl 1.1h [\'$\' for help]';

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe('Grbl: resume at an M0', () => {
  // The M0 fits into the receive buffer: it is written, and Grbl holds once it gets there. Grbl
  // answers the M0 only after cycle start (gc_execute_line() waits in protocol_exec_rt_suspend())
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

    // Grbl answers the line before the M0, then holds inside the M0 without answering it
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);
    expect(controller.sender.state.received).toBe(1);

    controller.command('gcode:resume');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n', '~', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');

    // The M0's reply after cycle start is the program's
    controller.runner.parse('ok');
    expect(controller.sender.state.received).toBe(2);
  });

  test('a raw ~ and Cycle Start at the paused job are its Resume: refused early, and they resume the workflow', () => {
    const { controller, writes } = setup(GrblController);
    startToTransmittedM0(controller);
    controller.runner.parse(GRBL_RUN);

    controller.write('~');
    controller.command('cyclestart');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);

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
    controller.runner.parse(GRBL_HOLD);

    controller.command('feeder:start');

    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n']);
    expect(controller.workflow.state).toBe('paused');
  });

  test('a Hold before the M0 is reached is not the M0: the lines before it are still unanswered', () => {
    const { controller } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2\nM0\nG0 X3');
    controller.command('gcode:start');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);

    expect(controller.checkJobResume('command "gcode:resume"').reason).toMatch(/has not reached the M0 yet/);
  });

  test('a feed hold on the way to the M0: Cycle Start releases it only, and the job stays paused until Grbl holds at the M0', () => {
    const { controller, writes, reads } = setup(GrblController);
    startToTransmittedM0(controller);
    controller.command('feedhold');
    controller.runner.parse('ok');

    // The operator's Hold, with only the M0 unanswered, is not the M0's
    controller.runner.parse(GRBL_HOLD);
    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });

    controller.command('cyclestart');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n', '!', '~']);
    expect(controller.workflow.state).toBe('paused');
    expect(reads).toContain('Released the feed hold. The program stays paused until the machine has stopped at the M0.');

    // Grbl moves on and holds inside the M0
    controller.runner.parse(GRBL_RUN);
    controller.runner.parse(GRBL_HOLD);
    controller.command('cyclestart');
    expect(written(writes)).toEqual(['G0 X1\n', 'M0\n', '!', '~', '~', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');
  });

  test('an M1 is reached once every line is answered and Grbl is Idle (Grbl ignores M1)', () => {
    const { controller } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nM1\nG0 X2');
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');

    controller.runner.parse('ok');
    controller.runner.parse(GRBL_IDLE);
    expect(controller.checkJobResume('command "gcode:resume"').allowed).toBe(false);

    controller.runner.parse('ok');
    controller.runner.parse(GRBL_IDLE);
    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });
  });

  test('a reply Grbl writes before a reset takes effect belongs to the job, not the Console', () => {
    const { controller, reads } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nG0 X2');
    controller.command('gcode:start');

    controller.command('reset');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_STARTUP);

    expect(reads).not.toContain('ok');
    expect(controller.jobStreamReservation.isFree()).toBe(true);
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

  test('an M0 followed by an M6: resuming the M0 does not skip the M6, Resume is refused until the machine has stopped there', () => {
    const { controller, writes } = setup(GrblController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nM0\nG0 X2\nM6 T2\nG0 X3');
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');

    // Grbl holds inside the M0: every line before it is answered
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_HOLD);
    expect(clientCommand(controller, 'gcode:resume')).toEqual({ allowed: true });
    // The M6 block goes out with the M6 in parentheses (Ignore M6)
    expect(written(writes).slice(-3)).toEqual(['~', 'G0 X2\n', '(M6) T2\n']);
    expect(controller.workflow.state).toBe('paused');

    // A second Resume (another client, or the same button again) before the next status report:
    // the last report still says Hold, so it counts as a feed hold on the way to the M6. It writes
    // a cycle start only; the job stays paused at the M6 and no program line goes out.
    let writesBefore = written(writes);
    expect(clientCommand(controller, 'gcode:resume')).toEqual({ allowed: true });
    expect(written(writes).slice(writesBefore.length)).toEqual(['~']);
    expect(controller.workflow.state).toBe('paused');

    // Once Grbl reports that it runs, Resume, Cycle Start and raw ~ are refused
    controller.runner.parse(GRBL_RUN);
    writesBefore = written(writes);
    expect(clientCommand(controller, 'gcode:resume').reason).toMatch(/has not reached the tool change \(M6\) yet/);
    expect(clientCommand(controller, 'cyclestart').allowed).toBe(false);
    expect(controller.checkClientRequest({ type: 'write', data: '~' }).allowed).toBe(false);
    expect(written(writes)).toEqual(writesBefore);

    // The M0, then the lines up to the M6, are answered; a fresh Idle settles the handoff
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_IDLE);
    expect(clientCommand(controller, 'gcode:resume')).toEqual({ allowed: true });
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

describe('Marlin: resume at an M0', () => {
  // Marlin finishes the moves before an M0, waits for the user and answers the M0 only once the
  // user continues on the machine (wait_for_user_response())
  const answerProgramLine = (controller) => {
    controller.history.writeSource = WRITE_SOURCE_SENDER;
    controller.history.writeLine = 'G0';
    controller.runner.parse('ok');
  };

  const startToWrittenM0 = (controller) => {
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nM0\nG0 X2');
    controller.command('gcode:start');
    answerProgramLine(controller);
    expect(controller.workflow.state).toBe('paused');
    expect(controller.sender.state.sent).toBe(2);
  };

  test('Resume is refused until Marlin reports that it waits for the user at the M0; the next line goes out with the M0\'s ok', () => {
    const { controller, writes, reads } = setup(MarlinController);
    startToWrittenM0(controller);
    expect(controller.checkJobResume('command "gcode:resume"').reason).toMatch(/has not reached the M0 yet/);

    controller.runner.parse('echo:busy: processing');
    expect(controller.checkJobResume('command "gcode:resume"').allowed).toBe(false);

    controller.runner.parse('echo:busy: paused for user');
    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });

    const writesBeforeResume = written(writes);
    controller.command('gcode:resume');
    expect(controller.workflow.state).toBe('running');
    expect(written(writes)).toEqual(writesBeforeResume);
    expect(reads).toContain('Marlin waits at the M0 for you to continue it on the machine. The program goes on after that.');

    // The user continues on the machine
    answerProgramLine(controller);
    expect(written(writes)).toEqual([...writesBeforeResume, 'G0 X2\n']);
  });

  test('the M0 host prompt counts as waiting for the user', () => {
    const { controller } = setup(MarlinController);
    startToWrittenM0(controller);

    controller.runner.parse('//action:prompt_begin M0 Stop');

    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });
  });

  test('without a report, Resume is allowed once the user has continued the M0 on the machine', () => {
    const { controller } = setup(MarlinController);
    startToWrittenM0(controller);

    answerProgramLine(controller);

    expect(controller.checkJobResume('command "gcode:resume"')).toEqual({ allowed: true });
  });
});
