/* eslint-env jest */
import {
  DEFAULT_SPINDLE_SPIN_UP_DELAY,
  getSpindleRestoreCommands,
  getSpindleSpinUpDelay,
  hasSpindleCommand,
  isSpindleOn,
  toSpindleState,
} from '../spindle-restore';

const state = (spindle, speed, coolant) => toSpindleState({ modal: { spindle, coolant }, spindle: speed });

describe('getSpindleSpinUpDelay', () => {
  test.each([
    [undefined, DEFAULT_SPINDLE_SPIN_UP_DELAY],
    [null, DEFAULT_SPINDLE_SPIN_UP_DELAY],
    ['', DEFAULT_SPINDLE_SPIN_UP_DELAY],
    ['abc', DEFAULT_SPINDLE_SPIN_UP_DELAY],
    [-1, DEFAULT_SPINDLE_SPIN_UP_DELAY],
    [true, DEFAULT_SPINDLE_SPIN_UP_DELAY],
    [0, 0],
    [2.5, 2.5],
    ['8', 8],
  ])('reads %j as %j seconds', (value, expected) => {
    expect(getSpindleSpinUpDelay(value)).toBe(expected);
  });
});

describe('toSpindleState', () => {
  test('reads spindle mode, speed and coolant from a Grbl parser state', () => {
    expect(state('M3', '12000.', 'M8')).toEqual({ spindle: 'M3', speed: 12000, coolant: ['M8'] });
    expect(state('M4', '0', ['M8', 'M7'])).toEqual({ spindle: 'M4', speed: 0, coolant: ['M7', 'M8'] });
    expect(state('M5', '', 'M9')).toEqual({ spindle: 'M5', speed: null, coolant: [] });
  });

  test('is null without a spindle mode', () => {
    expect(toSpindleState(null)).toBeNull();
    expect(toSpindleState({})).toBeNull();
    expect(toSpindleState({ modal: { spindle: '' } })).toBeNull();
  });
});

describe('isSpindleOn', () => {
  test('is true for M3 and M4', () => {
    expect(isSpindleOn(state('M3', '1', 'M9'))).toBe(true);
    expect(isSpindleOn(state('M4', '1', 'M9'))).toBe(true);
    expect(isSpindleOn(state('M5', '1', 'M9'))).toBe(false);
    expect(isSpindleOn(null)).toBe(false);
  });
});

describe('getSpindleRestoreCommands', () => {
  const program = state('M3', '12000', 'M8');

  test('restores nothing when nothing changed', () => {
    expect(getSpindleRestoreCommands(program, state('M3', '12000', 'M8'), 5)).toEqual([]);
  });

  test('restores nothing without a snapshot', () => {
    expect(getSpindleRestoreCommands(null, state('M5', '0', 'M9'), 5)).toEqual([]);
  });

  test('turns the spindle and coolant back on, then dwells for the spin-up delay', () => {
    expect(getSpindleRestoreCommands(program, state('M5', '12000', 'M9'), 5)).toEqual(['M3 S12000', 'M8', 'G4 P5']);
  });

  test('restores the program speed set over during the pause', () => {
    expect(getSpindleRestoreCommands(program, state('M3', '8000', 'M8'), 3)).toEqual(['M3 S12000', 'G4 P3']);
  });

  test('restores the direction', () => {
    expect(getSpindleRestoreCommands(program, state('M4', '12000', 'M8'), 5)).toEqual(['M3 S12000', 'G4 P5']);
  });

  test('restores coolant alone without a dwell', () => {
    expect(getSpindleRestoreCommands(program, state('M3', '12000', 'M9'), 5)).toEqual(['M8']);
  });

  test('turns off a coolant the program did not have on', () => {
    expect(getSpindleRestoreCommands(program, state('M3', '12000', ['M7', 'M8']), 5)).toEqual(['M9', 'M8']);
    expect(getSpindleRestoreCommands(state('M3', '12000', 'M9'), state('M3', '12000', 'M7'), 5)).toEqual(['M9']);
  });

  test('turns the spindle off when the program had it off', () => {
    expect(getSpindleRestoreCommands(state('M5', '12000', 'M9'), state('M3', '12000', 'M9'), 5)).toEqual(['M5 S12000']);
  });

  test('restores the whole snapshot when the current state is unknown', () => {
    expect(getSpindleRestoreCommands(program, null, 5)).toEqual(['M3 S12000', 'M9', 'M8', 'G4 P5']);
  });

  test('leaves out the dwell when the delay is 0', () => {
    expect(getSpindleRestoreCommands(program, state('M5', '12000', 'M8'), 0)).toEqual(['M3 S12000']);
  });

  test('leaves out the speed when the program speed is unknown', () => {
    expect(getSpindleRestoreCommands(state('M3', '', 'M9'), state('M5', '', 'M9'), 5)).toEqual(['M3', 'G4 P5']);
  });
});

describe('hasSpindleCommand', () => {
  test.each([
    ['M5', true],
    ['m05', true],
    ['M3 S1000', true],
    ['G0M5', true],
    ['G0 X1\nM4 S100', true],
    ['M30', false],
    ['M50', false],
    ['G0 X5', false],
    ['(M5) G4 P1', false],
    ['G0 X1 ; M5', false],
    [null, false],
  ])('%j -> %j', (data, expected) => {
    expect(hasSpindleCommand(data)).toBe(expected);
  });
});
