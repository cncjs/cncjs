/* eslint-env jest */
import config from '../../services/configstore';
import {
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  WRITE_SOURCE_SENDER,
  WRITE_SOURCE_SERVER,
} from '../constants';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import { JOB_STREAM_FREE, M6_HANDOFF_SETTLED } from '../utils/job-stream-reservation';
import { answerParserStateQueries, createController } from './helpers/createController';

// The built-in tool-change sequence at an M6 pause (#1101 §6): it owns the Feeder, only its own
// prompts continue or stop it (with their prompt ID), a failing line ends it, and the job cannot
// resume past an unfinished tool change.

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

const setup = (ControllerClass, { parserState = {} } = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => {
    if (key === 'events') {
      return [];
    }
    if (key === 'tool.toolChangePolicy') {
      return TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS;
    }
    return defaultValue;
  });
  const { controller, writes } = createController(ControllerClass);
  answerParserStateQueries(controller, parserState);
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

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

const written = (writes) => writes.map(({ data }) => data);
const lastWrite = (writes) => written(writes)[writes.length - 1];
const resumeCheck = (controller) => controller.checkJobResume('command "gcode:resume"');
const promptOf = (controller) => controller.feeder.state.holdReason;
const clientCommand = (controller, cmd, ...args) => controller.checkClientRequest({ type: 'command', cmd, args });

const NOT_RESUMABLE = /The tool change did not finish: .* The program cannot resume past the unfinished tool change/;

describe('Grbl built-in tool-change sequence', () => {
  const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';
  const PROBE_LINE = 'G91 G38.2 F10 Z-1\n';
  const OFFSET_LINE = 'G10 L20 P1 Z0\n';

  // The program has selected T1; its M6 block selects T2
  const PROGRAM = 'T1\nG0 X1\nT2 M6\nG0 X2';

  const startSequence = (controller) => {
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.jobStreamReservation.getHandoffPhase()).toBe(M6_HANDOFF_SETTLED);
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
  };

  // Answers each line of the sequence until it waits at a prompt, or until `line` was written
  const answerUntil = (controller, writes, { line = null } = {}) => {
    for (let i = 0; i < 50; ++i) {
      if (controller.feeder.state.hold || (line && lastWrite(writes) === line)) {
        return;
      }
      controller.runner.parse('ok');
    }
    throw new Error('The sequence did not reach the expected point');
  };

  // Continues every prompt and answers every line until the sequence has finished
  const finishSequence = (controller) => {
    for (let i = 0; i < 50; ++i) {
      if (controller.feeder.state.hold) {
        controller.command('feeder:start', { promptId: promptOf(controller).promptId });
      } else if (controller.manualWrites.hasOutstandingWrites()) {
        controller.runner.parse('ok');
      } else {
        return;
      }
    }
    throw new Error('The sequence did not finish');
  };

  test('the prompt carries a prompt ID; Continue needs it and works once', () => {
    const { controller, writes } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);

    const { data, msg, promptId } = promptOf(controller);
    expect(data).toBe('M0');
    expect(msg).toBe('Tool Change T2');
    expect(typeof promptId).toBe('string');
    // Published with the Feeder status, for every client and for a client that reattaches
    expect(controller.feeder.toJSON().holdReason.promptId).toBe(promptId);

    // Without the ID, or with another one, the prompt is not answered
    expect(clientCommand(controller, 'feeder:start').reason).toMatch(/can only be answered from its dialog/);
    expect(clientCommand(controller, 'feeder:start', { promptId: 'other' }).reason).toMatch(/no longer open/);
    const writesBefore = written(writes);
    controller.command('feeder:start');
    controller.command('feeder:start', { promptId: 'other' });
    expect(written(writes)).toEqual(writesBefore);

    // Job Resume cannot continue the sequence either
    expect(resumeCheck(controller).allowed).toBe(false);

    // With its ID: cycle start; Grbl answers the M0 after it, and that reply sends the next line
    expect(clientCommand(controller, 'feeder:start', { promptId })).toEqual({ allowed: true });
    controller.command('feeder:start', { promptId });
    expect(written(writes)).toEqual([...writesBefore, '~']);
    controller.runner.parse('ok');
    expect(written(writes)).toEqual([...writesBefore, '~', 'G53 G0 X0.000 Y0.000\n']);

    // The answer is used up
    expect(clientCommand(controller, 'feeder:start', { promptId }).allowed).toBe(false);
    expect(clientCommand(controller, 'feeder:stop', { promptId }).allowed).toBe(false);
  });

  test('each prompt gets a new ID; an old prompt\'s ID cannot stop the next one', () => {
    const { controller, writes } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);
    const first = promptOf(controller).promptId;
    controller.command('feeder:start', { promptId: first });
    answerUntil(controller, writes);

    const second = promptOf(controller);
    expect(second.msg).toBe('Restart Spindle');
    expect(second.promptId).not.toBe(first);

    const writesBefore = written(writes);
    controller.command('feeder:stop', { promptId: first });
    expect(written(writes)).toEqual(writesBefore);
    expect(controller.feeder.state.hold).toBe(true);
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
  });

  test('a client line cannot interleave with the sequence, and feeder:stop outside a prompt is refused', () => {
    const { controller } = setup(GrblController);
    startSequence(controller);

    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 X5' }).allowed).toBe(false);
    expect(clientCommand(controller, 'gcode', 'G0 X5').allowed).toBe(false);
    expect(clientCommand(controller, 'feeder:stop').reason).toMatch(/no prompt of it is waiting/);
  });

  test('Stop at the prompt ends the tool change; the job cannot resume past it, Stop still works', () => {
    const { controller, writes, reads } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);
    const { promptId } = promptOf(controller);

    controller.command('feeder:stop', { promptId });

    // Grbl holds inside the prompt's M0: a cycle start lets it answer, with nothing after it
    expect(lastWrite(writes)).toBe('~');
    expect(controller.feeder.size()).toBe(0);
    expect(controller.feeder.state.hold).toBe(false);
    expect(reads).toContain('The tool change did not finish: it was stopped at its prompt. The rest of the tool change was not sent. The program stays paused; stop the program.');
    const writesAfterStop = written(writes);
    controller.runner.parse('ok');
    expect(written(writes)).toEqual(writesAfterStop);

    expect(resumeCheck(controller).reason).toMatch(NOT_RESUMABLE);
    expect(clientCommand(controller, 'cyclestart').allowed).toBe(false);
    expect(controller.checkClientRequest({ type: 'write', data: '~' }).allowed).toBe(false);
    expect(clientCommand(controller, 'feeder:start', { promptId }).allowed).toBe(false);

    controller.command('gcode:stop');
    expect(controller.jobStreamReservation.getHandoffPhase()).toBe(null);
  });

  test('the probe line fails: no offset write and no later line, and neither the prompt nor Resume continues', () => {
    const { controller, writes, reads } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);
    const { promptId } = promptOf(controller);
    controller.command('feeder:start', { promptId });
    answerUntil(controller, writes, { line: PROBE_LINE });

    controller.runner.parse('error:9');

    expect(written(writes)).not.toContain(OFFSET_LINE);
    expect(controller.feeder.size()).toBe(0);
    expect(reads.find((line) => /^The tool change did not finish: a line failed with error:9/.test(line))).toBeDefined();

    // Late replies send nothing more
    const writesAfterError = written(writes);
    controller.runner.parse('ok');
    expect(written(writes)).toEqual(writesAfterError);

    expect(resumeCheck(controller).reason).toMatch(NOT_RESUMABLE);
    controller.command('gcode:resume');
    controller.command('feeder:start', { promptId });
    expect(written(writes)).toEqual(writesAfterError);
    expect(controller.workflow.state).toBe('paused');

    controller.command('gcode:stop');
    expect(controller.jobStreamReservation.getToolChangeAbortReason()).toBe(null);
  });

  test('an alarm during the sequence (a probe that did not touch) ends it', () => {
    const { controller, writes } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);
    controller.command('feeder:start', { promptId: promptOf(controller).promptId });
    answerUntil(controller, writes, { line: PROBE_LINE });

    controller.runner.parse('ALARM:5');
    controller.runner.parse('ok');

    expect(written(writes)).not.toContain(OFFSET_LINE);
    expect(resumeCheck(controller).reason).toMatch(/Grbl raised ALARM:5/);

    // Stop: Grbl stays in Alarm until $X. Its moves are gone, so the stopped job releases the
    // stream on the next report, and unlock is accepted (found on the dev board)
    controller.command('gcode:stop');
    controller.runner.parse('<Alarm|MPos:0.000,0.000,0.000|FS:0,0>');
    expect(controller.jobStreamReservation.getPhase()).toBe(JOB_STREAM_FREE);
    expect(clientCommand(controller, 'unlock')).toEqual({ allowed: true });
  });

  test('a finished sequence lets the job resume', () => {
    const { controller, writes } = setup(GrblController);
    startSequence(controller);
    finishSequence(controller);

    expect(written(writes)).toContain(OFFSET_LINE);
    expect(resumeCheck(controller)).toEqual({ allowed: true });
    const writesBeforeResume = writes.length;
    controller.command('gcode:resume');
    expect(controller.workflow.state).toBe('running');

    // gcode:load ends every program with a %wait (G4 P0.5)
    expect(written(writes).slice(writesBeforeResume)).toEqual(['~', 'G0 X2\n', 'G4 P0.5\n']);
  });

  // While the program runs, cncjs does not ask for the parser state
  test('uses the units, the work coordinate system and the spindle state that the program has set', () => {
    const { controller, writes } = setup(GrblController, { parserState: { wcs: 'G55', units: 'G20', spindle: 'M3' } });
    jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => ({
      'events': [],
      'tool.toolChangePolicy': TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
      'tool.toolChangeX': 50.8,
    }[key] ?? defaultValue));

    startSequence(controller);
    finishSequence(controller);

    expect(written(writes)).toContain('G53 G0 X2.0000 Y0.0000\n');
    expect(written(writes)).toContainEqual(expect.stringMatching(/^G10 L20 P2 Z/));
    // The spindle restarts before the program goes on
    expect(written(writes).slice(-2)).toEqual(['M3\n', 'G4 P5\n']);
  });

  test('receive buffer full at T2 M6: the prompt names T2 while Grbl reports T1, and Resume sends the block once', () => {
    const { controller, writes } = setup(GrblController);
    // Grbl's parser state still has T1
    controller.runner.state = {
      ...controller.runner.state,
      parserstate: { ...controller.runner.state.parserstate, tool: '1' },
    };

    // Two long lines fill the receive buffer so that the M6 block waits in the Sender
    const FILL = 'G1 X100.0000 Y100.0000 Z100.0000 A10.0000 B10.0000 F1000';
    controller.command('gcode:load', 'a.gcode', `${FILL}\n${FILL}\nT2 M6\nG0 X2`);
    controller.command('gcode:start');
    expect(controller.workflow.state).toBe('paused');
    expect(controller.sender.state.sent).toBe(2);
    expect(controller.sender.sp.line).toMatch(/^T2/);

    // No sequence and no prompt before the earlier lines are answered and Grbl is Idle
    controller.runner.parse(IDLE);
    expect(controller.feeder.state.hold).toBe(false);
    expect(controller.feeder.size()).toBe(0);
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);

    answerUntil(controller, writes);
    expect(controller.runner.getTool()).toBe(1);
    expect(promptOf(controller).msg).toBe('Tool Change T2');

    finishSequence(controller);
    const writesBeforeResume = writes.length;
    controller.command('gcode:resume');

    // The waiting block goes out once, as filtered before, and counts once. gcode:load ends every
    // program with a %wait (G4 P0.5).
    const programWrites = written(writes).slice(writesBeforeResume).filter((data) => data !== '~');
    expect(programWrites).toEqual(['T2 (M6)\n', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.sender.state.sent).toBe(5);
    expect(controller.workflow.state).toBe('running');
    expect(controller.jobStreamReservation.getHandoffPhase()).toBe(null);

    // Its reply does not start a second tool change
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    expect(controller.feeder.size()).toBe(0);
    expect(controller.jobStreamReservation.getHandoffPhase()).toBe(null);
  });

  test('a prompt from a stopped job cannot answer the prompt of the next job\'s tool change', () => {
    const { controller, writes } = setup(GrblController);
    startSequence(controller);
    answerUntil(controller, writes);
    const first = promptOf(controller).promptId;

    // Stop: the prompt's M0 is answered, Grbl is Idle, the stream is free
    controller.command('gcode:stop');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.jobStreamReservation.getPhase()).toBe(JOB_STREAM_FREE);
    expect(controller.feeder.state.hold).toBe(false);

    startSequence(controller);
    answerUntil(controller, writes);
    const second = promptOf(controller).promptId;
    expect(second).not.toBe(first);

    const writesBefore = written(writes);
    expect(clientCommand(controller, 'feeder:start', { promptId: first }).reason).toMatch(/no longer open/);
    expect(clientCommand(controller, 'feeder:stop', { promptId: first }).reason).toMatch(/no longer open/);
    controller.command('feeder:start', { promptId: first });
    controller.command('feeder:stop', { promptId: first });
    expect(written(writes)).toEqual(writesBefore);
    expect(promptOf(controller).promptId).toBe(second);

    controller.command('feeder:start', { promptId: second });
    expect(written(writes).slice(writesBefore.length)).toEqual(['~']);
  });
});

describe('Smoothie built-in tool-change sequence', () => {
  const IDLE = '<Idle|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>';

  test('a failing line ends the sequence before its next line', () => {
    const { controller, writes } = setup(SmoothieController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nT2 M6\nG0 X2');
    controller.command('gcode:start');
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
    const writesAtFirstLine = written(writes);

    controller.runner.parse('error:Unsupported command');
    controller.runner.parse('ok');

    expect(written(writes)).toEqual(writesAtFirstLine);
    expect(resumeCheck(controller).reason).toMatch(NOT_RESUMABLE);
  });
});

describe('Marlin built-in tool-change sequence', () => {
  test('a failing line ends the sequence before its next line', () => {
    const { controller, writes } = setup(MarlinController);
    controller.command('gcode:load', 'a.gcode', 'G0 X1\nT2 M6\nG0 X2');
    controller.command('gcode:start');
    for (let i = 0; i < 2; ++i) {
      controller.history.writeSource = WRITE_SOURCE_SENDER;
      controller.history.writeLine = 'G0 X1';
      controller.runner.emit('ok', { raw: 'ok' });
    }
    // The motion barrier's reply
    controller.history.writeSource = WRITE_SOURCE_SERVER;
    controller.history.writeLine = 'M400';
    controller.runner.emit('ok', { raw: 'ok' });
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
    const writesAtFirstLine = written(writes);

    controller.runner.emit('error', { raw: 'Error:Failed', message: 'Failed' });
    controller.runner.emit('ok', { raw: 'ok' });

    expect(written(writes)).toEqual(writesAtFirstLine);
    expect(resumeCheck(controller).reason).toMatch(NOT_RESUMABLE);
  });
});

describe('TinyG built-in tool-change sequence', () => {
  const startSequence = (controller) => {
    controller.runner.parse('{"qr":28}'); // TinyG reports its planner size: an empty queue
    controller.command('gcode:load', 'a.nc', 'G0 X1\nT2 M6\nG0 X2');
    controller.command('gcode:start');
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    controller.runner.parse('{"sr":{"stat":3}}');
    controller.runner.parse('{"r":{"qr":28},"f":[1,0,10]}');
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
  };

  test('a line goes on with its response, not with a queue report', () => {
    const { controller, writes } = setup(TinyGController);
    startSequence(controller);
    const writesAtFirstLine = written(writes);

    controller.runner.parse('{"qr":27}');
    expect(written(writes)).toEqual(writesAtFirstLine);

    controller.runner.parse('{"r":{},"f":[1,0,8]}');
    expect(written(writes).length).toBe(writesAtFirstLine.length + 1);
  });

  test('a response with an error status ends the sequence before its next line', () => {
    const { controller, writes } = setup(TinyGController);
    startSequence(controller);
    const writesAtFirstLine = written(writes);

    controller.runner.parse('{"r":{},"f":[1,100,8]}');
    controller.runner.parse('{"qr":28}');

    expect(written(writes)).toEqual(writesAtFirstLine);
    expect(resumeCheck(controller).reason).toMatch(/a line failed with error:100/);
  });
});
