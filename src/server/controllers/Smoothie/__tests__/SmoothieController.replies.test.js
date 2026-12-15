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
    // The pause's suspend line is a console command: Smoothie sends no reply for it
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('console commands and some $ commands get no reply (SimpleShell)', () => {
    const { controller } = setup();

    controller.write('suspend\nresume\nversion\n$I\n$S\n$J X1\n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('the error for an unknown console command is credited to no line', () => {
    const { controller, reads } = setup();
    controller.write('G4 P1\n');
    controller.write('foo\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    // SimpleShell: error:Unsupported command - <word>
    controller.runner.parse('error:Unsupported command - foo');
    expect(reads).toContain('error:Unsupported command - foo');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);

    // The G4's own ok
    controller.runner.parse('ok');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);
  });

  test('the error for an unknown console command neither advances nor pauses a running program', () => {
    const { controller } = setup();
    controller.command('gcode:load', 'a.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    const { sent, received } = controller.sender.state;

    controller.runner.parse('error:Unsupported command - foo');

    expect(controller.sender.state.sent).toBe(sent);
    expect(controller.sender.state.received).toBe(received);
    expect(controller.workflow.state).toBe('running');
  });

  test('$G, $#, $H and $J with -r or -c get a reply; $X only while Smoothie is halted', () => {
    const { controller } = setup();

    controller.write('$G\n$#\n$H\n$J X1 -r\n$J -c X1\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(5);

    controller.manualWrites.reset();
    controller.write('$X\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    controller.runner.parse('<Alarm|MPos:0.0000,0.0000,0.0000|WPos:0.0000,0.0000,0.0000>');
    controller.write('$X\n');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(1);
  });

  test('comments, empty lines and other uppercase lines get a reply (GcodeDispatch)', () => {
    const { controller } = setup();

    controller.write('(note)\n; note\n\nX10\nQ1\n$Z\n');

    expect(controller.manualWrites.getUnansweredLineCount()).toBe(6);
  });

  test('a feed hold during the job takes no program line\'s ok', () => {
    const { controller } = setup();
    controller.command('gcode:load', 'test.gcode', 'G0 X1\nG0 X2');
    controller.command('gcode:start');
    const { sent } = controller.sender.state;

    // Smoothie's hold is the suspend line, which gets no reply
    controller.command('feedhold');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    for (let i = 0; i < sent; ++i) {
      controller.runner.parse('ok');
    }
    expect(controller.sender.state.received).toBe(sent);
  });

  test('after Resume, the next ok answers the first program line written after it', () => {
    const { controller } = setup();
    controller.command('gcode:load', 'test.gcode', LONG_PROGRAM);
    controller.command('gcode:start');
    controller.command('gcode:pause');
    const { sent } = controller.sender.state;
    for (let i = 0; i < sent; ++i) {
      controller.runner.parse('ok');
    }

    controller.command('gcode:resume');
    expect(controller.manualWrites.getUnansweredLineCount()).toBe(0);

    controller.runner.parse('ok');
    expect(controller.sender.state.received).toBe(sent + 1);
  });
});
