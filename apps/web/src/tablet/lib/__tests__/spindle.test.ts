/* eslint-env jest */
import {
  SPINDLE_ACTIONS, canUseSpindleAction, coolantState, maxSpindleSpeed, needsSpindleConfirm, spindleCommand,
  spindleDirection, validateSpeed, type SpindleGate,
} from '../spindle';

const gate = (over: Partial<SpindleGate> = {}): SpindleGate => ({
  isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle', ...over,
});

describe('spindleCommand (same G-code as the desktop Spindle widget)', () => {
  it('sends the S word only for a speed above 0', () => {
    expect(spindleCommand('cw', 1200)).toBe('M3 S1200');
    expect(spindleCommand('ccw', 800.5)).toBe('M4 S800.5');
    expect(spindleCommand('cw', 0)).toBe('M3');
    expect(spindleCommand('ccw', 0)).toBe('M4');
  });

  it('maps stop and coolant keys', () => {
    expect(spindleCommand('stop', 5000)).toBe('M5');
    expect(spindleCommand('mist', 5000)).toBe('M7');
    expect(spindleCommand('flood', 5000)).toBe('M8');
    expect(spindleCommand('off', 5000)).toBe('M9');
  });
});

describe('canUseSpindleAction', () => {
  it('allows every key when Idle and no program runs', () => {
    SPINDLE_ACTIONS.forEach((action) => expect(canUseSpindleAction(action, gate())).toBe(true));
  });

  it('is off when not connected or not Grbl', () => {
    SPINDLE_ACTIONS.forEach((action) => {
      expect(canUseSpindleAction(action, gate({ isOpen: false }))).toBe(false);
      expect(canUseSpindleAction(action, gate({ controllerType: 'Marlin' }))).toBe(false);
    });
  });

  it('starts the spindle only when Idle', () => {
    ['Hold', 'Run', 'Jog', 'Alarm', 'Door', 'Check', 'Home', 'Sleep', ''].forEach((state) => {
      expect(canUseSpindleAction('cw', gate({ activeState: state }))).toBe(false);
      expect(canUseSpindleAction('ccw', gate({ activeState: state }))).toBe(false);
    });
  });

  it('stops the spindle and switches coolant in Hold', () => {
    (['stop', 'mist', 'flood', 'off'] as const).forEach((action) => {
      expect(canUseSpindleAction(action, gate({ activeState: 'Hold' }))).toBe(true);
    });
    expect(canUseSpindleAction('stop', gate({ activeState: 'Run' }))).toBe(false);
    expect(canUseSpindleAction('off', gate({ activeState: 'Alarm' }))).toBe(false);
  });

  it('is off while a program runs; a paused program only allows stop and coolant', () => {
    SPINDLE_ACTIONS.forEach((action) => {
      expect(canUseSpindleAction(action, gate({ workflowState: 'running', activeState: 'Run' }))).toBe(false);
    });
    expect(canUseSpindleAction('cw', gate({ workflowState: 'paused', activeState: 'Hold' }))).toBe(false);
    expect(canUseSpindleAction('stop', gate({ workflowState: 'paused', activeState: 'Hold' }))).toBe(true);
  });
});

describe('needsSpindleConfirm', () => {
  it('asks before a start only', () => {
    expect(SPINDLE_ACTIONS.filter(needsSpindleConfirm)).toEqual(['cw', 'ccw']);
  });
});

describe('validateSpeed', () => {
  it('accepts numbers, a decimal comma and 0', () => {
    expect(validateSpeed('1000')).toEqual({ ok: true, value: 1000 });
    expect(validateSpeed(' 750,5 ')).toEqual({ ok: true, value: 750.5 });
    expect(validateSpeed('0')).toEqual({ ok: true, value: 0 });
  });

  it('names the reason for a refusal', () => {
    expect(validateSpeed('')).toEqual({ ok: false, reason: 'empty' });
    expect(validateSpeed('abc')).toEqual({ ok: false, reason: 'format' });
    expect(validateSpeed('1e3')).toEqual({ ok: false, reason: 'format' });
    expect(validateSpeed('-5')).toEqual({ ok: false, reason: 'negative' });
    expect(validateSpeed('2000000')).toEqual({ ok: false, reason: 'max' });
  });
});

describe('modal helpers', () => {
  it('reads the spindle direction', () => {
    expect(spindleDirection('M3')).toBe('cw');
    expect(spindleDirection('M4')).toBe('ccw');
    expect(spindleDirection('M5')).toBe('off');
    expect(spindleDirection('')).toBe('off');
  });

  it('reads mist and flood independently', () => {
    expect(coolantState('')).toEqual({ mist: false, flood: false });
    expect(coolantState('M7')).toEqual({ mist: true, flood: false });
    expect(coolantState('M7 M8')).toEqual({ mist: true, flood: true });
  });

  it('reads $30', () => {
    expect(maxSpindleSpeed({ $30: '24000' })).toBe(24000);
    expect(maxSpindleSpeed({})).toBeNull();
    expect(maxSpindleSpeed(undefined)).toBeNull();
  });
});
