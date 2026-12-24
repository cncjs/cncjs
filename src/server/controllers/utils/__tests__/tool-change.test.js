/* eslint-env jest */
import { findToolNumber, getToolChangeMessage, isToolNumber } from '../tool-change';

describe('findToolNumber', () => {
  test('takes the T word of a parsed block', () => {
    expect(findToolNumber(['T2', 'M6'])).toBe(2);
    expect(findToolNumber(['M6', 't12'])).toBe(12);
    expect(findToolNumber(['T3.0'])).toBe(3);
  });

  test('returns null without a T word or with a malformed one', () => {
    expect(findToolNumber(['M6'])).toBe(null);
    expect(findToolNumber(['T'])).toBe(null);
    expect(findToolNumber(['T1.5'])).toBe(null);
    expect(findToolNumber(undefined)).toBe(null);
  });
});

describe('getToolChangeMessage', () => {
  test('names the tool when it is known', () => {
    expect(getToolChangeMessage(2)).toBe('Tool Change T2');
    expect(getToolChangeMessage(0)).toBe('Tool Change T0');
    expect(getToolChangeMessage(null)).toBe('Tool Change');
  });

  test('isToolNumber accepts non-negative integers only', () => {
    expect(isToolNumber(1)).toBe(true);
    expect(isToolNumber(-1)).toBe(false);
    expect(isToolNumber('2')).toBe(false);
  });
});
