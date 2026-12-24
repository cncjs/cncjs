/* eslint-env jest */
import config from '../../services/configstore';
import {
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
  WRITE_SOURCE_SENDER,
  WRITE_SOURCE_SERVER,
} from '../constants';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import {
  JOB_STREAM_ACTIVE,
  M6_HANDOFF_CONFIRMING,
  M6_HANDOFF_PENDING,
  M6_HANDOFF_SETTLED,
} from '../utils/job-stream-reservation';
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

const setup = (ControllerClass, { toolChangePolicy = TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS, isParserStateAnswered = true } = {}) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => {
    if (key === 'events') {
      return [];
    }
    if (key === 'tool.toolChangePolicy') {
      return toolChangePolicy;
    }
    return defaultValue;
  });
  const { controller, writes } = createController(ControllerClass);
  if (isParserStateAnswered) {
    answerParserStateQueries(controller);
  }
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
const queryCount = (writes) => written(writes).filter((data) => data === '?').length;
const handoffPhase = (controller) => controller.jobStreamReservation.getHandoffPhase();
const resumeCheck = (controller) => controller.checkJobResume('command "gcode:resume"');

const PROGRAM = 'G0 X1\nM6 T2\nG0 X2';
const NOT_AT_M6 = /the program has not reached the tool change \(M6\) yet/;

const startAtM6 = (controller) => {
  controller.command('gcode:load', 'a.gcode', PROGRAM);
  controller.command('gcode:start');
  expect(controller.workflow.state).toBe('paused');
  expect(handoffPhase(controller)).toBe(M6_HANDOFF_PENDING);
};

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop().destroy();
  }
  jest.restoreAllMocks();
});

describe.each([
  ['Grbl', GrblController, '<Idle|MPos:0.000,0.000,0.000|FS:0,0>'],
  ['Smoothie', SmoothieController, '<Idle|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>'],
])('%s parser state at the M6', (_name, ControllerClass, IDLE) => {
  const countQueries = (writes) => written(writes).filter((data) => data === '$G\n').length;

  // The machine has stopped at the M6, and $G is not answered yet
  const setupAtM6 = (toolChangePolicy) => {
    const harness = setup(ControllerClass, { toolChangePolicy, isParserStateAnswered: false });
    startAtM6(harness.controller);
    harness.controller.runner.parse('ok');
    harness.controller.runner.parse('ok');
    expect(countQueries(harness.writes)).toBe(0);
    harness.controller.runner.parse(IDLE);
    expect(countQueries(harness.writes)).toBe(1);
    return harness;
  };

  test.each([
    ['Ignore M6', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS],
    ['built-in tool change', TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS],
  ])('%s: the handoff settles once the parser state is known', (_policyName, toolChangePolicy) => {
    const { controller, writes } = setupAtM6(toolChangePolicy);
    const writesAtM6 = written(writes);

    // The next poll does not ask again
    controller.queryStatusReport();
    controller.runner.parse(IDLE);
    expect(countQueries(writes)).toBe(1);
    expect(written(writes).filter((data) => data !== '?')).toEqual(writesAtM6.filter((data) => data !== '?'));
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    controller.runner.parse('[GC:G0 G54 G17 G20 G90 G94 M3 M9 T1 F0 S1000]');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);
    controller.runner.parse('ok');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(controller.runner.getModalGroup()).toMatchObject({ units: 'G20', spindle: 'M3' });
    expect(controller.manualWrites.hasOutstandingWrites()).toBe(toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS);
  });

  test('asks again if the answer was lost', () => {
    const { controller, writes } = setupAtM6();
    controller.actionTime.queryParserState -= 2000;

    controller.queryStatusReport();
    controller.runner.parse(IDLE);

    expect(countQueries(writes)).toBe(2);
  });

  test('an answer after Stop starts nothing', () => {
    const { controller, writes } = setupAtM6(TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS);
    controller.command('gcode:stop');
    const writesAtStop = written(writes);

    controller.runner.parse('[GC:G0 G54 G17 G21 G90 G94 M3 M9 T1 F0 S1000]');
    controller.runner.parse('ok');

    expect(written(writes)).toEqual(writesAtStop);
    expect(controller.feeder.size()).toBe(0);
  });
});

describe('Grbl M6 handoff', () => {
  const RUN = '<Run|MPos:0.000,0.000,0.000|FS:500,0>';
  const HOLD = '<Hold:0|MPos:0.000,0.000,0.000|FS:0,0>';
  const IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';

  test('Ignore M6: an Idle report that no query after the last program reply asked for is no evidence', () => {
    const { controller, writes } = setup(GrblController);
    startAtM6(controller);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    // A report nobody asked for after the M6 (a cached Idle)
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_PENDING);
    expect(queryCount(writes)).toBe(0);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);
  });

  test('the post-ACK query goes out with the last program reply, and its Idle report settles the handoff', () => {
    const { controller, writes } = setup(GrblController);
    startAtM6(controller);
    expect(queryCount(writes)).toBe(0);

    controller.runner.parse('ok');
    expect(queryCount(writes)).toBe(0);

    controller.runner.parse('ok');
    expect(queryCount(writes)).toBe(1);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(resumeCheck(controller)).toEqual({ allowed: true });

    controller.command('gcode:resume');
    expect(controller.workflow.state).toBe('running');
    expect(handoffPhase(controller)).toBe(null);
  });

  test('a poll outstanding before the last reply and a client ? share one query; its pre-ACK Idle and a fresh Run do not settle', () => {
    const { controller, writes, reads } = setup(GrblController);
    startAtM6(controller);

    // The poll is outstanding before the last program reply
    expect(controller.queryStatusReport()).toBe(true);
    expect(queryCount(writes)).toBe(1);

    // The client's ? does not write a second query
    controller.write('?');
    expect(queryCount(writes)).toBe(1);

    controller.runner.parse('ok');
    controller.runner.parse('ok');
    expect(queryCount(writes)).toBe(1);

    // The delayed report answers the poll from before the last reply: no evidence. The client
    // gets it, and the post-ACK query goes out now.
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);
    expect(reads.filter((line) => line === IDLE)).toHaveLength(1);
    expect(queryCount(writes)).toBe(2);

    // The post-ACK report shows Grbl still moving
    controller.runner.parse(RUN);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);
    expect(queryCount(writes)).toBe(2);

    // The next poll's Idle settles it
    controller.queryStatusReport();
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
  });

  test('a query whose report is late does not let that report settle the handoff', () => {
    const { controller, writes } = setup(GrblController);
    startAtM6(controller);
    controller.queryStatusReport(); // before the last program reply
    controller.runner.parse('ok');
    controller.runner.parse('ok');

    // No report within the timeout: another query goes out after the last reply
    controller.statusQueries.pending.forEach((query) => {
      query.sentAt -= 5000;
    });
    expect(controller.queryStatusReport()).toBe(true);
    expect(queryCount(writes)).toBe(2);

    // The late report answers the first query, whenever it arrives
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);

    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
  });

  test('built-in tool change: the sequence starts only once the handoff has settled, and Resume waits for it', () => {
    const { controller, writes } = setup(GrblController, { toolChangePolicy: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS });
    startAtM6(controller);
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    const writesBeforeSettle = written(writes);
    expect(controller.feeder.size()).toBe(0);

    controller.runner.parse(IDLE);

    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(written(writes).length).toBeGreaterThan(writesBeforeSettle.length);
    expect(resumeCheck(controller).reason).toMatch(/commands in the feeder/);
  });

  test('Stop before the handoff settles: the tool-change sequence never starts', () => {
    const { controller, writes } = setup(GrblController, { toolChangePolicy: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS });
    startAtM6(controller);

    controller.command('gcode:stop');
    expect(handoffPhase(controller)).toBe(null);
    const writesAtStop = written(writes);

    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);

    expect(written(writes)).toEqual(writesAtStop);
    expect(controller.feeder.size()).toBe(0);
  });

  test('cycle start releases a feed hold on the way to the M6 and keeps the program paused', () => {
    const { controller, writes, reads } = setup(GrblController);
    startAtM6(controller);
    controller.runner.parse(HOLD);
    const writesBefore = written(writes);

    controller.command('cyclestart');

    expect(written(writes)).toEqual([...writesBefore, '~']);
    expect(controller.workflow.state).toBe('paused');
    expect(reads).toContain('Released the feed hold. The program stays paused until the machine has stopped at the tool change (M6).');

    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
  });

  test('Send M6 to the firmware: the program keeps the stream, with no pause, no handoff and no tool-change sequence', () => {
    const { controller, writes } = setup(GrblController, { toolChangePolicy: TOOL_CHANGE_POLICY_SEND_M6_COMMANDS });
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');

    // gcode:load ends every program with a %wait (G4 P0.5)
    expect(written(writes)).toEqual(['G0 X1\n', 'M6 T2\n', 'G0 X2\n', 'G4 P0.5\n']);
    expect(controller.workflow.state).toBe('running');
    expect(controller.jobStreamReservation.getPhase()).toBe(JOB_STREAM_ACTIVE);
    expect(handoffPhase(controller)).toBe(null);
    expect(controller.feeder.isLocked()).toBe(true);
    expect(controller.feeder.size()).toBe(0);
    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 Z10' }).allowed).toBe(false);
  });
});

describe('Smoothie M6 handoff', () => {
  const IDLE = '<Idle|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>';

  test('Resume waits for an Idle report asked for after the last program reply', () => {
    const { controller, writes } = setup(SmoothieController);
    startAtM6(controller);

    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_PENDING);

    controller.runner.parse('ok');
    controller.runner.parse('ok');
    expect(queryCount(writes)).toBe(1);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(resumeCheck(controller)).toEqual({ allowed: true });
  });

  test('Idle while suspended is no evidence; cycle start resumes the suspend only', () => {
    const { controller, writes, reads } = setup(SmoothieController);
    startAtM6(controller);
    controller.command('feedhold');
    expect(written(writes)).toContain('suspend\n');

    // The program lines' replies; suspend is a console command and gets none
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    expect(queryCount(writes)).toBe(1);

    // Smoothie shows Idle while it finishes its suspend
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);

    controller.command('cyclestart');
    expect(written(writes)).toContain('resume\n');
    expect(controller.workflow.state).toBe('paused');
    expect(reads).toContain('Released the hold. The program stays paused until the machine has stopped at the tool change (M6).');

    // Still suspended until Smoothie says it has resumed: a report now proves nothing
    controller.queryStatusReport();
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);

    controller.runner.parse('// Resuming print');

    // The report to the query written while still suspended, then the one asked for after it
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).not.toBe(M6_HANDOFF_SETTLED);
    controller.runner.parse(IDLE);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
  });

  test('a client ? while a query is outstanding writes nothing', () => {
    const { controller, writes } = setup(SmoothieController);

    controller.write('?');
    controller.command('statusreport');

    expect(queryCount(writes)).toBe(1);
    expect(controller.actionMask.replyStatusReport).toBe(true);
  });
});

describe('Marlin M6 handoff', () => {
  const answerProgramLine = (controller) => {
    controller.history.writeSource = WRITE_SOURCE_SENDER;
    controller.history.writeLine = 'G0 X1';
    controller.runner.emit('ok', { raw: 'ok' });
  };

  const answerMotionBarrier = (controller) => {
    controller.history.writeSource = WRITE_SOURCE_SERVER;
    controller.history.writeLine = 'M400';
    controller.runner.emit('ok', { raw: 'ok' });
  };

  const startMarlinAtM6 = (controller) => {
    controller.command('gcode:load', 'a.gcode', PROGRAM);
    controller.command('gcode:start');
    answerProgramLine(controller);
    expect(controller.workflow.state).toBe('paused');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_PENDING);
  };

  test('the last program reply is followed by M400, and its reply settles the handoff', () => {
    const { controller, writes } = setup(MarlinController);
    startMarlinAtM6(controller);
    expect(written(writes)).not.toContain('M400\n');

    answerProgramLine(controller);
    expect(written(writes)[written(writes).length - 1]).toBe('M400\n');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    answerMotionBarrier(controller);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(resumeCheck(controller)).toEqual({ allowed: true });
  });

  test('built-in tool change: the sequence starts after the motion barrier', () => {
    const { controller, writes } = setup(MarlinController, { toolChangePolicy: TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS });
    startMarlinAtM6(controller);
    answerProgramLine(controller);
    const writesAtBarrier = written(writes);
    expect(writesAtBarrier[writesAtBarrier.length - 1]).toBe('M400\n');

    answerMotionBarrier(controller);

    expect(written(writes).length).toBeGreaterThan(writesAtBarrier.length);
    expect(resumeCheck(controller).reason).toMatch(/commands in the feeder/);
  });
});

describe('TinyG M6 handoff', () => {
  const QUERY = '{"qr":""}\n';

  test('after the last response a queue report is asked for; the handoff settles once it is answered with an empty planner and a stopped machine', () => {
    const { controller, writes } = setup(TinyGController);
    controller.runner.parse('{"qr":28}'); // TinyG reports its planner size: an empty queue
    controller.command('gcode:load', 'a.nc', PROGRAM);
    controller.command('gcode:start');
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    expect(controller.workflow.state).toBe('paused');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_PENDING);

    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    expect(written(writes)).toContain(QUERY);
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);

    // The server's own queue report is no operator's line waiting for a reply
    expect(controller.getJobState().unansweredManualLines).toBe(0);

    // Reports pushed before the queue report is answered do not settle it
    controller.runner.parse('{"sr":{"stat":3}}');
    controller.runner.parse('{"qr":28}');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);
    expect(resumeCheck(controller).reason).toMatch(NOT_AT_M6);

    controller.runner.parse('{"r":{"qr":28},"f":[1,0,10]}');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
    expect(resumeCheck(controller)).toEqual({ allowed: true });
  });

  test('a planner still running keeps the handoff open until TinyG reports it empty', () => {
    const { controller } = setup(TinyGController);
    controller.runner.parse('{"qr":28}'); // TinyG reports its planner size: an empty queue
    controller.command('gcode:load', 'a.nc', PROGRAM);
    controller.command('gcode:start');
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    controller.runner.parse('{"r":{},"f":[1,0,4]}');
    controller.runner.parse('{"sr":{"stat":5}}');

    controller.runner.parse('{"r":{"qr":27},"f":[1,0,10]}');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);

    controller.runner.parse('{"qr":28}');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_CONFIRMING);

    controller.runner.parse('{"sr":{"stat":3}}');
    expect(handoffPhase(controller)).toBe(M6_HANDOFF_SETTLED);
  });
});
