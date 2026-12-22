import { DEFAULT_KEYPAD_MAPPING, KEYPAD_FIXED_ACTIONS } from '@cncjs-next/shared/keypad';
import {
  ACTION_ROWS, assignKey, clearAction, extraActions, formatSteps, keysForAction, parseFeedrate, parseSteps,
} from '../mapping';

describe('action rows', () => {
  it('list every fixed action once', () => {
    expect([...ACTION_ROWS].sort()).toEqual([...KEYPAD_FIXED_ACTIONS].sort());
  });
});

describe('mapping edits', () => {
  it('finds the keys of an action', () => {
    expect(keysForAction(DEFAULT_KEYPAD_MAPPING, 'jog:x+')).toEqual(['KEY_KP6']);
    expect(keysForAction({ KEY_B: 'reset', KEY_A: 'reset' }, 'reset')).toEqual(['KEY_A', 'KEY_B']);
    expect(keysForAction({}, 'reset')).toEqual([]);
  });

  it('assigning moves the action to the new key and frees the old keys', () => {
    const next = assignKey({ KEY_A: 'reset', KEY_B: 'homing' }, 'reset', 'KEY_C');
    expect(next).toEqual({ KEY_B: 'homing', KEY_C: 'reset' });
  });

  it('assigning a key that is taken steals it from the other action', () => {
    const next = assignKey({ KEY_A: 'reset', KEY_B: 'homing' }, 'unlock', 'KEY_B');
    expect(next).toEqual({ KEY_A: 'reset', KEY_B: 'unlock' });
  });

  it('does not change its input', () => {
    const mapping = { KEY_A: 'reset' };
    assignKey(mapping, 'reset', 'KEY_B');
    clearAction(mapping, 'reset');
    expect(mapping).toEqual({ KEY_A: 'reset' });
  });

  it('clears an action', () => {
    expect(clearAction({ KEY_A: 'reset', KEY_B: 'homing' }, 'reset')).toEqual({ KEY_B: 'homing' });
  });

  it('lists macro actions that are not table rows', () => {
    expect(extraActions({ KEY_A: 'reset', KEY_B: 'macro:2', KEY_C: 'macro:1', KEY_D: 'macro:2' })).toEqual(['macro:1', 'macro:2']);
  });
});

describe('parseSteps', () => {
  it.each([
    ['0.01, 0.1, 1, 10', [0.01, 0.1, 1, 10]],
    ['0.5 5', [0.5, 5]],
    ['0,1 1', [0.1, 1]],
    ['1; 2', [1, 2]],
    [' 3 ', [3]],
  ])('%j', (text, values) => {
    expect(parseSteps(text)).toEqual({ ok: true, values });
  });

  it.each(['', 'a', '0', '-1', '1 1', '1001', '1 2 3 4 5 6 7 8 9 10 11 12 13'])('rejects %j', (text) => {
    expect(parseSteps(text)).toEqual({ ok: false });
  });

  it('formats a list', () => {
    expect(formatSteps([0.01, 0.1, 1])).toBe('0.01, 0.1, 1');
  });
});

describe('parseFeedrate', () => {
  it('accepts a positive number up to the limit', () => {
    expect(parseFeedrate('800')).toBe(800);
    expect(parseFeedrate('12,5')).toBe(12.5);
    ['', '0', '-3', 'x', '20001'].forEach((text) => expect(parseFeedrate(text)).toBeNull());
  });
});
