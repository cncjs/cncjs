/* eslint-env jest */
import { createMemoryStorage } from '../../../lib/storage';
import { HISTORY_KEY, HISTORY_LIMIT, pushHistory, stepHistory } from '../history';
import { loadStringList, saveStringList } from '../persist';

describe('pushHistory', () => {
  it('appends trimmed commands and ignores blanks', () => {
    expect(pushHistory(['a'], '  b ')).toEqual(['a', 'b']);
    expect(pushHistory(['a'], '   ')).toEqual(['a']);
  });

  it('moves a repeated command to the newest position', () => {
    expect(pushHistory(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
  });

  it('keeps the last 50', () => {
    let list: string[] = [];
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      list = pushHistory(list, `G0 X${i}`);
    }
    expect(list).toHaveLength(HISTORY_LIMIT);
    expect(list[0]).toBe('G0 X10');
    expect(list[HISTORY_LIMIT - 1]).toBe(`G0 X${HISTORY_LIMIT + 9}`);
  });
});

describe('stepHistory', () => {
  it('does nothing on an empty history', () => {
    expect(stepHistory(0, null, -1)).toBeNull();
    expect(stepHistory(0, null, 1)).toBeNull();
  });

  it('walks back to the oldest and stops there', () => {
    expect(stepHistory(3, null, -1)).toBe(2);
    expect(stepHistory(3, 2, -1)).toBe(1);
    expect(stepHistory(3, 0, -1)).toBe(0);
  });

  it('walks forward and returns to the draft past the newest', () => {
    expect(stepHistory(3, 0, 1)).toBe(1);
    expect(stepHistory(3, 2, 1)).toBeNull();
    expect(stepHistory(3, null, 1)).toBeNull();
  });
});

describe('persistence per device', () => {
  it('round-trips the list', () => {
    const storage = createMemoryStorage();
    saveStringList(HISTORY_KEY, ['$$', 'G0 X1'], storage);
    expect(loadStringList(HISTORY_KEY, storage)).toEqual(['$$', 'G0 X1']);
  });

  it('survives corrupt or foreign data', () => {
    expect(loadStringList('k', createMemoryStorage({ k: '{oops' }))).toEqual([]);
    expect(loadStringList('k', createMemoryStorage({ k: '{"a":1}' }))).toEqual([]);
    expect(loadStringList('k', createMemoryStorage({ k: '["a",1,null,"b"]' }))).toEqual(['a', 'b']);
    expect(loadStringList('k', null)).toEqual([]);
  });

  it('does not throw when storage is unavailable', () => {
    expect(saveStringList('k', ['a'], null)).toBe(false);
  });
});
