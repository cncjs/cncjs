/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { canClickMacro } from 'app/widgets/Macro/selectors';
import {
  ackErrorMessage, firstLine, gridColumns, hasMotionWords, insertAtCaret, isMacroRunning, macroTraits, runAvailability, validateMacro,
} from '../macroLogic';

describe('hasMotionWords', () => {
  test.each([
    'G0 X1', 'g1 x1 f100', 'G01 X1', 'G00', 'G2 X1 Y1 I1', 'G3 X1 Y1 J1', 'G28', 'G30', 'G28.1', 'G38.2 Z-5 F50',
    '$H', '$J=G91 X1 F100', 'G91 G0 X1\nG90', 'M3 S1000\nG1 X5',
  ])('motion: %j', (content) => {
    expect(hasMotionWords(content)).toBe(true);
  });

  test.each([
    '', 'G90', 'G91', 'G10 L20 P1 X0', 'G17', 'G21', 'G54', 'G92 X0', 'M3 S1000', '$G', '$$', 'G4 P1',
    '(G0 X1 in a comment)', '; G1 X1', '%wait = 1', '%x = G0', 'G300', 'M30 (G1 later)',
  ])('no motion: %j', (content) => {
    expect(hasMotionWords(content)).toBe(false);
  });

  test('a comment before real motion does not hide it', () => {
    expect(hasMotionWords('(move) G0 X1')).toBe(true);
  });
});

describe('firstLine', () => {
  test('first code line, trimmed', () => {
    expect(firstLine('  G91 G0 X1\nG90')).toBe('G91 G0 X1');
  });
  test('skips blank lines and comment-only lines', () => {
    expect(firstLine('\n; start\n(note)\nG0 X1')).toBe('G0 X1');
  });
  test('only comments: falls back to the first comment, empty stays empty', () => {
    expect(firstLine('; only')).toBe('; only');
    expect(firstLine('')).toBe('');
  });
});

describe('gridColumns', () => {
  test('portrait 2, landscape 3, wide landscape 4', () => {
    expect(gridColumns('portrait', 820)).toBe(2);
    expect(gridColumns('portrait', 768)).toBe(2);
    expect(gridColumns('landscape', 900)).toBe(3);
    expect(gridColumns('landscape', 1180)).toBe(4);
  });
  test('never more columns than fit, at least one', () => {
    expect(gridColumns('portrait', 300)).toBe(1);
    expect(gridColumns('landscape', 450)).toBe(2);
    expect(gridColumns('landscape', 50)).toBe(1);
  });
  test('unknown width uses the orientation default', () => {
    expect(gridColumns('portrait', 0)).toBe(2);
    expect(gridColumns('landscape', 0)).toBe(3);
  });
});

describe('runAvailability with the desktop selector', () => {
  const grbl = (activeState: string) => ({
    status: { activeState, mpos: { x: 0, y: 0, z: 0 }, wpos: { x: 0, y: 0, z: 0 } },
    parserstate: { modal: { units: 'G21' } },
  });
  const view = (activeState: string, workflow?: string) => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('controller:state', 'Grbl', grbl(activeState));
    if (workflow) {
      store.dispatch('workflow:state', workflow as 'running');
    }
    const machine = store.getState();
    return runAvailability({
      isOpen: machine.connection.isOpen,
      workflowState: machine.workflow.state,
      canClick: canClickMacro(machine),
    });
  };

  test('allowed when Idle or Run', () => {
    expect(view('Idle')).toEqual({ allowed: true, reason: null });
    expect(view('Run').allowed).toBe(true);
  });
  test('blocked for Alarm, Hold, Door', () => {
    for (const s of ['Alarm', 'Hold:0', 'Door:0']) {
      expect(view(s)).toEqual({ allowed: false, reason: 'not-ready' });
    }
  });
  test('blocked while a job runs', () => {
    expect(view('Run', 'running')).toEqual({ allowed: false, reason: 'job-running' });
  });
  test('blocked when not connected', () => {
    expect(runAvailability({ isOpen: false, workflowState: 'idle', canClick: false }).reason).toBe('not-connected');
  });
});

describe('ackErrorMessage', () => {
  test('uses the server message, a string, or the fallback', () => {
    expect(ackErrorMessage({ code: 'ERR_MACRO_NOT_FOUND', message: 'Cannot find the macro: id=x' }, 'f')).toBe('Cannot find the macro: id=x');
    expect(ackErrorMessage('boom', 'f')).toBe('boom');
    expect(ackErrorMessage({}, 'f')).toBe('f');
    expect(ackErrorMessage(undefined, 'f')).toBe('f');
  });
});

describe('macroTraits', () => {
  test('relative nudge: motion on X only', () => {
    expect(macroTraits('G91 G0 X1\nG90')).toEqual({ motion: true, axes: ['x'], spindle: false, lines: 2 });
  });

  test('park: axes of all motion lines in X Y Z A order, comments ignored', () => {
    const t = macroTraits('(park Y)\nG53 G0 Z0\nG53 G0 X0 Y0 ; A5');
    expect(t.motion).toBe(true);
    expect(t.axes).toEqual(['x', 'y', 'z']);
  });

  test('G10/G92 axis words are not movement and no motion means no axes', () => {
    expect(macroTraits('G10 L20 P1 X0 Y0 Z0')).toEqual({ motion: false, axes: [], spindle: false, lines: 1 });
    expect(macroTraits('G92 X0').axes).toEqual([]);
  });

  test('probe: G10 line does not add axes, motion lines do', () => {
    expect(macroTraits('G38.2 Z-20 F50\nG10 L20 P1 X0 Z1.5\nG0 Z5').axes).toEqual(['z']);
  });

  test('modal motion: a bare coordinate line after G1 moves', () => {
    expect(macroTraits('G1 X1 F100\nY2 A3').axes).toEqual(['x', 'y', 'a']);
    expect(macroTraits('G1 X1\nG80\nY2').axes).toEqual(['x']);
  });

  test('spindle words M3, M4, M5 but not M30 or M8', () => {
    expect(macroTraits('M3 S1000').spindle).toBe(true);
    expect(macroTraits('M05').spindle).toBe(true);
    expect(macroTraits('M4 S5').spindle).toBe(true);
    expect(macroTraits('M30').spindle).toBe(false);
    expect(macroTraits('M8').spindle).toBe(false);
    expect(macroTraits('(M3 comment)').spindle).toBe(false);
  });

  test('empty content', () => {
    expect(macroTraits('')).toEqual({ motion: false, axes: [], spindle: false, lines: 0 });
  });

  test('motion agrees with hasMotionWords', () => {
    ['$H', '$J=G91 X1', 'G28', 'M3\nG1 X5', 'G90'].forEach((c) => {
      expect(macroTraits(c).motion).toBe(hasMotionWords(c));
    });
  });
});

describe('validateMacro', () => {
  test('accepts a name and content, trims the name, keeps the content as typed', () => {
    expect(validateMacro('  Park ', 'G53 G0 Z0\n')).toEqual({ ok: true, name: 'Park', content: 'G53 G0 Z0\n' });
  });

  test('a blank name is invalid and reported before the content', () => {
    expect(validateMacro('', 'G0 X1')).toEqual({ ok: false, field: 'name' });
    expect(validateMacro('   ', 'G0 X1')).toEqual({ ok: false, field: 'name' });
    expect(validateMacro('', '')).toEqual({ ok: false, field: 'name' });
  });

  test('empty or blank content is invalid', () => {
    expect(validateMacro('Park', '')).toEqual({ ok: false, field: 'content' });
    expect(validateMacro('Park', ' \n\t ')).toEqual({ ok: false, field: 'content' });
  });
});

describe('insertAtCaret', () => {
  test('inserts at the caret and puts the caret behind the snippet', () => {
    expect(insertAtCaret('G0 X1', 2, 2, '%wait\n')).toEqual({ text: 'G0%wait\n X1', caret: 8 });
  });

  test('replaces the selection', () => {
    expect(insertAtCaret('G0 X1 Y2', 3, 5, '[posx]')).toEqual({ text: 'G0 [posx] Y2', caret: 9 });
  });

  test('appends at the end and into an empty text', () => {
    expect(insertAtCaret('abc', 3, 3, 'd')).toEqual({ text: 'abcd', caret: 4 });
    expect(insertAtCaret('', 0, 0, '[posx]')).toEqual({ text: '[posx]', caret: 6 });
  });

  test('clamps out-of-range and swapped positions', () => {
    expect(insertAtCaret('abc', 10, 12, 'd')).toEqual({ text: 'abcd', caret: 4 });
    expect(insertAtCaret('abc', -4, -1, 'd')).toEqual({ text: 'dabc', caret: 1 });
    expect(insertAtCaret('abcd', 3, 1, 'X')).toEqual({ text: 'aXd', caret: 2 });
  });
});

describe('isMacroRunning', () => {
  test('idle feeder, missing status: not running', () => {
    expect(isMacroRunning(null)).toBe(false);
    expect(isMacroRunning(undefined)).toBe(false);
    expect(isMacroRunning({ queue: 0, pending: false })).toBe(false);
  });

  test('queued lines or a line waiting for its ok: running', () => {
    expect(isMacroRunning({ queue: 3, pending: false })).toBe(true);
    expect(isMacroRunning({ queue: 0, pending: true })).toBe(true);
  });
});
