/* eslint-env jest */
import config from '../../services/configstore';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import { createProbedPositionVariables } from '../utils/probe-sequence';
import { createController } from './helpers/createController';

jest.mock('../../lib/logger', () => {
  const levels = ['error', 'warn', 'info', 'verbose', 'debug', 'silly'];
  const log = {};
  levels.forEach(level => {
    log[level] = () => {};
  });
  const factory = () => log;
  factory.levels = levels;
  factory.getLevel = () => 'info';
  factory.setLevel = () => {};
  return factory;
});

const PROFILE = {
  id: 'probe-1',
  name: '3D probe',
  kind: '3d-probe',
  operations: ['z', 'corner', 'bore'],
  tipDiameter: 2,
  plateThickness: 0,
  wallThickness: 0,
  searchDistance: 20,
  releaseDistance: 1,
  pauseDuration: 0.5,
  retractDistance: 5,
  fastFeedrate: 100,
  slowFeedrate: 25,
  travelFeedrate: 500,
};
const REQUEST = { operation: 'z', profileId: 'probe-1', params: {} };

const PROBE_MOVE = /^G38\.2/;
const OFFSET = /^(G10|G92)/;

// The work offset of the test machine: work X0 is at machine X100
const WORK_OFFSET_X = 100;

// How each controller answers a line. `failure` makes the line fail. getContactX() returns the work X
// at which the probe touches.
const createGrblAnswers = (parse, getContactX) => (line, failure) => {
  if (failure === 'error') {
    parse('error:22');
    return;
  }
  if (failure === 'no contact') {
    parse('ALARM:5');
    parse('[PRB:0.000,0.000,0.000:0]');
    parse('ok');
    return;
  }
  if (PROBE_MOVE.test(line) && failure !== 'no report') {
    parse(`[PRB:${(getContactX() + WORK_OFFSET_X).toFixed(3)},0.000,-5.000:1]`);
  }
  parse('ok');
};

const CONTROLLERS = [
  {
    name: 'Grbl',
    ControllerClass: GrblController,
    idle: '<Idle|MPos:100.000,0.000,0.000|FS:0,0|WCO:100.000,0.000,0.000>',
    createAnswers: createGrblAnswers,
  },
  {
    name: 'Smoothie',
    ControllerClass: SmoothieController,
    idle: '<Idle|MPos:100.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000|F:1000.0,100.0>',
    createAnswers: createGrblAnswers,
  },
  {
    name: 'TinyG',
    ControllerClass: TinyGController,
    idle: '{"sr":{"stat":3,"mpox":100,"mpoy":0,"mpoz":0,"posx":0,"posy":0,"posz":0}}',
    createAnswers: (parse, getContactX) => {
      let isProbing = false;
      let hasContact = false;
      return (line, failure) => {
        // Like g2core: the line after a probe move is read once the probe move is over
        if (isProbing) {
          isProbing = false;
          parse(`{"prb":{"e":${hasContact ? 1 : 0},"x":${getContactX() + WORK_OFFSET_X},"y":0,"z":-5}}`);
        }
        if (failure === 'error') {
          parse('{"r":{},"f":[3,130,6]}');
          return;
        }
        if (PROBE_MOVE.test(line)) {
          isProbing = true;
          hasContact = (failure !== 'no contact');
        }
        parse('{"r":{},"f":[3,0,6]}');
        parse('{"qr":32}');
      };
    },
  },
  {
    name: 'Marlin',
    ControllerClass: MarlinController,
    idle: null,
    createAnswers: (parse, getContactX) => (line, failure) => {
      if (failure === 'error') {
        parse('Error:Bad line');
      } else if (failure === 'no contact') {
        parse('Error:Failed to reach target');
      } else if (line === 'M114') {
        parse(`X:${getContactX().toFixed(2)} Y:0.00 Z:-5.00 E:0.00 Count X:0 Y:0 Z:0`);
      }
      parse('ok');
    },
  },
];

const controllers = [];

/**
 * @brief Connects a controller to a device that answers every line.
 * @param entry - the entry of CONTROLLERS
 * @param getFailure - optional; gets a line and the number of lines before it, and returns how the
 *   line fails: 'error', 'no contact', 'no report' (Grbl and Smoothie), or undefined
 * @param contactsX - optional; the work X of each contact in turn
 * @return the controller, the lines written, answerAll() and the messages sent to the Console
 */
const setup = ({ ControllerClass, idle, createAnswers }, getFailure = () => undefined, contactsX = []) => {
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => (
    { 'probe.profiles': [PROFILE], 'events': [] }[key] ?? defaultValue
  ));
  const { controller } = createController(ControllerClass);
  clearInterval(controller.queryTimer);
  clearInterval(controller.timer?.query);
  controllers.push(controller);

  // Skip the queries Grbl gets on the first report
  controller.initialized = true;

  const parse = (line) => controller.runner.parse(line);
  if (idle) {
    parse(idle);
  }
  jest.spyOn(controller.runner, 'getModalGroup').mockReturnValue({ units: 'G21', wcs: 'G54', spindle: 'M5' });

  const lines = [];
  const pending = [];
  const remainingContactsX = [...contactsX];
  const answer = createAnswers(parse, () => remainingContactsX.shift() ?? 0);
  controller.connection = {
    isOpen: true,
    write: (data, context) => {
      const line = String(data).trim();
      if (ControllerClass === MarlinController) {
        controller.history.writeSource = context?.source ?? 'server';
        controller.history.writeLine = line;
      }
      pending.push(line);
      if (line !== 'M114') {
        lines.push(line);
      }
    },
    // Status queries are not of interest here
    writeBytes: (bytes) => {
      const command = String.fromCharCode(...bytes);
      if (command !== '?') {
        lines.push(command);
      }
    },
    removeAllListeners: () => {},
    close: (callback) => callback && callback(),
  };

  const answerAll = () => {
    let count = 0;
    while (pending.length > 0) {
      const line = pending.shift();
      answer(line, getFailure(line, count));
      ++count;
    }
  };

  const messages = [];
  const states = [];
  controller.addConnection({
    id: 'test',
    emit: (eventName, data) => {
      if (eventName === 'serialport:read') {
        messages.push(data);
      }
      if (eventName === 'probe:state') {
        states.push(data);
      }
    },
  });

  return { controller, lines, pending, answerAll, messages, states, parse };
};

afterEach(() => {
  controllers.splice(0).forEach(controller => {
    if (controller.runner) {
      controller.destroy();
    }
  });
  jest.restoreAllMocks();
});

describe.each(CONTROLLERS)('$name', (entry) => {
  test('previews exactly the lines it runs, and reports the end', () => {
    const { controller, lines, answerAll } = setup(entry);
    const onPreview = jest.fn();
    const onEnd = jest.fn();

    controller.command('probe:preview', REQUEST, onPreview);
    expect(lines).toEqual([]);

    controller.command('probe:run', REQUEST, onEnd);
    expect(onEnd).not.toHaveBeenCalled();
    answerAll();

    const [err, preview] = onPreview.mock.calls[0];
    expect(err).toBeNull();
    expect(preview.steps.map(({ type }) => type)).toEqual(['probe', 'moveBy', 'pause', 'probe', 'moveTo', 'setWorkPosition']);
    // Expressions are evaluated when the line is sent
    expect(lines.map(line => line.split(' ')[0])).toEqual(
      preview.lines.filter(line => !line.startsWith('%')).map(line => line.split(' ')[0])
    );
    expect(lines.filter(line => PROBE_MOVE.test(line))).toHaveLength(2);
    expect(onEnd.mock.calls).toEqual([[null]]);
  });

  // Each probe move in turn: the first and the second pass
  test.each([
    ['error', 0],
    ['error', 1],
    ['no contact', 0],
    ['no contact', 1],
  ])('sets no offset after a failed probe move (%s, pass %i)', (failure, failingPass) => {
    let pass = 0;
    const { controller, lines, answerAll, messages } = setup(entry, (line) => {
      if (!PROBE_MOVE.test(line)) {
        return undefined;
      }
      return (pass++ === failingPass) ? failure : undefined;
    });
    const onEnd = jest.fn();

    controller.command('probe:run', REQUEST, onEnd);
    answerAll();

    expect(lines.filter(line => PROBE_MOVE.test(line))).toHaveLength(failingPass + 1);
    expect(lines.filter(line => OFFSET.test(line))).toEqual([]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0].message).toMatch(/^Probing stopped: /);
    expect(messages.filter(message => /^Probing stopped: /.test(message))).toHaveLength(1);
    expect(controller.feeder.isSequenceRunning()).toBe(false);
  });

  test('refuses other lines while it runs, but not a reset', () => {
    const { controller, answerAll } = setup(entry);
    const check = (cmd, ...args) => controller.checkClientRequest({ type: 'command', cmd, args }).allowed;
    controller.command('probe:run', REQUEST);

    expect(check('gcode', 'G0 X1')).toBe(false);
    expect(check('homing')).toBe(false);
    expect(check('probe:run', REQUEST)).toBe(false);
    expect(controller.checkClientRequest({ type: 'writeln', data: 'G0 X1' }).allowed).toBe(false);
    expect(check('reset')).toBe(true);
    expect(check('feedhold')).toBe(true);
    expect(check('probe:preview', REQUEST)).toBe(true);

    answerAll();
    expect(check('gcode', 'G0 X1')).toBe(true);
  });

  test('a reset or a closed connection ends the sequence', () => {
    ['reset', 'close'].forEach(ending => {
      const { controller } = setup(entry);
      const onEnd = jest.fn();
      controller.command('probe:run', REQUEST, onEnd);

      if (ending === 'reset') {
        controller.command('reset');
      } else {
        controller.close(() => {});
      }

      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(onEnd.mock.calls[0][0].message).toEqual(expect.any(String));
      expect(controller.feeder.isSequenceRunning()).toBe(false);
    });
  });

  test('moves to the middle of a bore, from the results of the slow passes', () => {
    const { controller, lines, answerAll } = setup(entry, undefined, [-10.5, -10, 14.5, 14]);
    const onEnd = jest.fn();

    controller.command('probe:run', {
      ...REQUEST,
      operation: 'bore',
      params: { axes: 'x', diameter: 25 },
    }, onEnd);
    answerAll();

    expect(onEnd.mock.calls).toEqual([[null]]);
    expect(lines.filter(line => PROBE_MOVE.test(line))).toHaveLength(4);
    const toMiddle = lines.indexOf('G1 X2.000 F500');
    expect(lines[toMiddle - 1]).toBe('G90');
    expect(lines.findIndex(line => OFFSET.test(line))).toBeGreaterThan(toMiddle);
  });

  test('reports the progress and the results', () => {
    const { controller, answerAll, states } = setup(entry, undefined, [-10.5, -10, 14.5, 14]);

    controller.command('probe:run', { ...REQUEST, operation: 'bore', params: { axes: 'x', diameter: 25 } });
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ status: 'running', finishedSteps: 0, contacts: [], results: [] });
    answerAll();

    const finishedSteps = states.map(state => state.finishedSteps);
    expect(finishedSteps).toEqual([...finishedSteps].sort((a, b) => a - b));
    expect(new Set(states.map(state => state.contacts.length))).toEqual(new Set([0, 1, 2, 3, 4]));
    const last = states[states.length - 1];
    expect(last).toMatchObject({ status: 'succeeded', message: '' });
    expect(last.finishedSteps).toBe(last.steps.length);
    expect(last.results).toEqual([
      { type: 'position', axis: 'X', value: expect.closeTo(2, 6), expectedValue: undefined },
      { type: 'diameter', axis: 'X', value: expect.closeTo(26, 6), expectedValue: 25 },
    ]);
  });

  test('tells a client that connects during a run about it', () => {
    const { controller, answerAll } = setup(entry);
    const emit = jest.fn();
    controller.command('probe:run', REQUEST);

    controller.addConnection({ id: 'late', emit });
    expect(emit).toHaveBeenCalledWith('probe:state', expect.objectContaining({ status: 'running' }));

    answerAll();
    emit.mockClear();
    controller.addConnection({ id: 'later', emit });
    expect(emit).not.toHaveBeenCalledWith('probe:state', expect.anything());
  });

  test('Stop does nothing without a run', () => {
    const { controller, lines, states } = setup(entry);

    controller.command('probe:stop');

    expect(lines).toEqual([]);
    expect(states).toEqual([]);
  });

  test('puts back the relative mode of the user after a failed line', () => {
    const { controller, lines, answerAll, parse } = setup(entry, (line) => (PROBE_MOVE.test(line) ? 'error' : undefined));
    controller.runner.getModalGroup.mockReturnValue({ units: 'G20', distance: 'G90', wcs: 'G55', spindle: 'M5' });

    controller.command('probe:run', REQUEST);
    answerAll();
    if (entry.idle) {
      parse(entry.idle);
    }
    answerAll();

    const expected = (entry.name === 'Marlin') ? ['G90', 'G20'] : ['G90', 'G20', 'G55'];
    expect(lines.slice(-expected.length)).toEqual(expected);
  });

  test('runs manual lines and stops them on a failed line', () => {
    const manual = { operation: 'manual', lines: ['G91', 'G38.2 Z-10 F0', 'G90', 'G10 L20 P1 Z0'] };
    const { controller, lines, answerAll } = setup(entry, (line) => (PROBE_MOVE.test(line) ? 'error' : undefined));
    const onEnd = jest.fn();

    controller.command('probe:run', manual, onEnd);
    answerAll();

    expect(lines.slice(0, 2)).toEqual(['G91', 'G38.2 Z-10 F0']);
    expect(lines.filter(line => OFFSET.test(line))).toEqual([]);
    expect(onEnd.mock.calls[0][0].message).toMatch(/^Probing stopped: /);
  });

  test('writes nothing for an invalid request', () => {
    const { controller, lines } = setup(entry);
    const onEnd = jest.fn();

    controller.command('probe:run', { ...REQUEST, profileId: 'unknown' }, onEnd);
    controller.command('probe:run', { ...REQUEST, operation: 'edge' }, onEnd);
    controller.command('probe:run', undefined, onEnd);
    controller.command('probe:run', { operation: 'manual', lines: [null] }, onEnd);

    expect(lines).toEqual([]);
    expect(onEnd).toHaveBeenCalledTimes(4);
    onEnd.mock.calls.forEach(([err]) => expect(err.message).toEqual(expect.any(String)));
  });

  test('refuses to start while the spindle is on or another line is unanswered', () => {
    const { controller, lines, answerAll } = setup(entry);
    const onEnd = jest.fn();

    controller.runner.getModalGroup.mockReturnValue({ units: 'G21', wcs: 'G54', spindle: 'M3' });
    controller.command('probe:run', REQUEST, onEnd);
    expect(onEnd.mock.calls[0][0].message).toContain('spindle');

    controller.runner.getModalGroup.mockReturnValue({ units: 'G21', wcs: 'G54', spindle: 'M5' });
    controller.command('gcode', 'G0 X1');
    controller.command('probe:run', REQUEST, onEnd);
    expect(onEnd.mock.calls[1][0].message).toContain('still running');
    expect(lines).toEqual(['G0 X1']);

    answerAll();
    controller.command('probe:run', REQUEST, onEnd);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});

test('the probe result is in the active units, and undefined without a result', () => {
  const position = { x: 25.4, y: -12.7, z: 0 };

  expect(createProbedPositionVariables(position, { units: 'G21' })).toEqual({ probedx: 25.4, probedy: -12.7, probedz: 0 });
  expect(createProbedPositionVariables(position, { units: 'G20' })).toEqual({ probedx: 1, probedy: -0.5, probedz: 0 });
  expect(createProbedPositionVariables(null, { units: 'G21' })).toEqual({});
});

describe('Stop', () => {
  const [grbl, smoothie, tinyg, marlin] = CONTROLLERS;
  let now;

  beforeEach(() => {
    now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  const start = (entry) => {
    const harness = setup(entry);
    const onEnd = jest.fn();
    harness.controller.command('probe:run', REQUEST, onEnd);
    harness.controller.command('probe:stop');
    const getStatus = () => harness.states[harness.states.length - 1].status;
    expect(getStatus()).toBe('stopping');
    expect(onEnd).not.toHaveBeenCalled();
    // Nothing else may move the machine until it stands still
    expect(harness.controller.checkClientRequest({ type: 'command', cmd: 'gcode', args: ['G0 X1'] }).allowed).toBe(false);
    return { ...harness, onEnd, getStatus };
  };

  test('Grbl: resets only once the feed hold is complete, then puts back the modal state', () => {
    const { controller, lines, pending, parse, onEnd, getStatus, answerAll } = start(grbl);
    const getRealtimeBytes = () => lines.filter(line => ['!', '\x18'].includes(line));
    expect(getRealtimeBytes()).toEqual(['!']);

    // A report from before the hold
    parse('<Idle|MPos:100.000,0.000,0.000|FS:0,0>');
    expect(getRealtimeBytes()).toEqual(['!']);

    now += 600;
    parse('<Hold:1|MPos:100.000,0.000,-1.000|FS:0,0>');
    expect(getRealtimeBytes()).toEqual(['!']);
    parse('<Hold:0|MPos:100.000,0.000,-1.200|FS:0,0>');
    expect(getRealtimeBytes()).toEqual(['!', '\x18']);
    expect(getStatus()).toBe('stopping');

    parse('Grbl 1.1h [\'$\' for help]');
    expect(getStatus()).toBe('stopped');
    expect(onEnd.mock.calls[0][0].message).toContain('Grbl was reset');

    pending.length = 0;
    lines.length = 0;
    parse('<Idle|MPos:100.000,0.000,-1.200|FS:0,0>');
    answerAll();
    expect(lines).toEqual(['G90', 'G21', 'G54']);
    expect(controller.checkClientRequest({ type: 'command', cmd: 'gcode', args: ['G0 X1'] }).allowed).toBe(true);
  });

  test('Grbl: holds again when a line started after the hold, and gives up in the end', () => {
    const { lines, parse, getStatus, onEnd } = start(grbl);

    now += 600;
    parse('<Run|MPos:100.000,0.000,-1.000|FS:100,0>');
    expect(lines.filter(line => line === '!')).toHaveLength(2);

    now += 3000;
    parse('<Hold:1|MPos:100.000,0.000,-1.000|FS:0,0>');
    expect(getStatus()).toBe('stopped');
    expect(lines).not.toContain('\x18');
    expect(onEnd.mock.calls[0][0].message).toContain('Reset');
  });

  test('Smoothie: halts at once', () => {
    const { lines, getStatus } = setupStop(smoothie);

    expect(lines).toContain('\x18');
    expect(getStatus()).toBe('stopped');
  });

  test('TinyG: kills the job and waits until the machine has stopped', () => {
    const { controller, lines, parse, getStatus } = start(tinyg);
    expect(lines).toEqual(expect.arrayContaining(['!', '%', 'M30']));

    parse('{"sr":{"stat":5}}');
    now += 600;
    controller.continueProbeStop();
    expect(getStatus()).toBe('stopping');
    parse('{"sr":{"stat":3}}');
    expect(getStatus()).toBe('stopped');
  });

  test('Marlin: ends after the move in flight', () => {
    const { lines, answerAll, getStatus } = start(marlin);
    expect(lines).toEqual(['G91']);

    answerAll();

    expect(getStatus()).toBe('stopped');
    expect(lines).toEqual(['G91', 'G90', 'G21']);
  });

  function setupStop(entry) {
    const harness = setup(entry);
    harness.controller.command('probe:run', REQUEST);
    harness.controller.command('probe:stop');
    return { ...harness, getStatus: () => harness.states[harness.states.length - 1].status };
  }
});

describe('A reset', () => {
  const [grbl, smoothie] = CONTROLLERS;

  test.each([
    ['Grbl', grbl, ({ parse }) => parse('Grbl 1.1h [\'$\' for help]')],
    ['Smoothie', smoothie, ({ controller }) => controller.command('reset')],
  ])('%s: does not leave a parser state query waiting for its answer', (_name, entry, reset) => {
    const harness = setup(entry);
    const { controller } = harness;
    controller.writeParserStateQuery(1000);
    expect(controller.actionMask.queryParserState.state).toBe(true);

    reset(harness);

    expect(controller.actionMask.queryParserState).toEqual({ state: false, reply: false });
  });

  test('Grbl: the parser state is asked for again with the next poll', () => {
    const { controller, lines, parse } = setup(grbl);
    controller.ready = true;
    controller.throttledQueryParserState();
    expect(lines).toEqual(['$G']);

    parse('Grbl 1.1h [\'$\' for help]');
    controller.throttledQueryParserState.cancel(); // Do not wait for the next poll
    controller.throttledQueryParserState();

    expect(lines).toEqual(['$G', '$G']);
  });
});

describe('Grbl reports', () => {
  const [grbl] = CONTROLLERS;

  test.each([
    ['the probe is triggered', '<Idle|MPos:0.000,0.000,0.000|FS:0,0|Pn:P>', 'already triggered'],
    ['the machine moves', '<Jog|MPos:0.000,0.000,0.000|FS:0,0>', 'not idle'],
    ['Grbl is in alarm', '<Alarm|MPos:0.000,0.000,0.000|FS:0,0>', 'not idle'],
  ])('refuses to start while %s', (_name, status, message) => {
    const { controller, lines, parse } = setup(grbl);
    const onEnd = jest.fn();
    parse(status);

    controller.command('probe:run', REQUEST, onEnd);

    expect(onEnd.mock.calls[0][0].message).toContain(message);
    expect(lines).toEqual([]);
  });

  test('ends the sequence if a contact is not reported', () => {
    let probeMoves = 0;
    const { controller, lines, answerAll, states } = setup(grbl, (line) => {
      probeMoves += PROBE_MOVE.test(line) ? 1 : 0;
      return (probeMoves === 2) ? 'no report' : undefined;
    });
    const onEnd = jest.fn();

    controller.command('probe:run', REQUEST, onEnd);
    answerAll();

    expect(onEnd.mock.calls).toEqual([[{ message: expect.stringContaining('did not report the contact') }]]);
    expect(states[states.length - 1]).toMatchObject({ status: 'failed', results: [] });
    expect(lines.filter(line => OFFSET.test(line) || line.includes('NaN'))).toEqual([]);
    expect(PROBE_MOVE.test(lines.filter(line => line.startsWith('G1 ') || PROBE_MOVE.test(line)).pop())).toBe(true);
  });

  test('a reset from outside ends the sequence', () => {
    const { controller, parse } = setup(grbl);
    const onEnd = jest.fn();
    controller.command('probe:run', REQUEST, onEnd);

    parse('Grbl 1.1h [\'$\' for help]');

    expect(onEnd.mock.calls[0][0].message).toContain('Grbl was reset');
  });

  test('results do not end up in an autolevel grid that was not finished', () => {
    const { controller, answerAll } = setup(grbl);
    controller.probeState.probePoints = [{ x: 0, y: 0 }, { x: 10, y: 0 }];

    controller.command('probe:run', REQUEST);
    answerAll();

    expect(controller.probeState.probedPositions).toEqual([]);
  });
});
