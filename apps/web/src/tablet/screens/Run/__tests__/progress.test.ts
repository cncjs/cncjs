/* eslint-env jest */
import {
  currentLineText, elapsedMs, formatDuration, isFinished, progressPercent, remainingMs, type ProgressInput
} from '../lib/progress';

const sender = (patch: Partial<ProgressInput> = {}): ProgressInput => ({
  total: 100, sent: 0, received: 0, startTime: 0, finishTime: 0, elapsedTime: 0, remainingTime: 0, ...patch,
});

describe('formatDuration', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(59999)).toBe('0:59');
    expect(formatDuration(61000)).toBe('1:01');
    expect(formatDuration(3600000)).toBe('1:00:00');
    expect(formatDuration(3723000)).toBe('1:02:03');
  });

  it('shows a placeholder for unknown values, not zero', () => {
    expect(formatDuration(null)).toBe('--:--');
    expect(formatDuration(undefined)).toBe('--:--');
    expect(formatDuration(Number.NaN)).toBe('--:--');
    expect(formatDuration(-5)).toBe('--:--');
  });
});

describe('progressPercent', () => {
  it('uses acknowledged lines and clamps', () => {
    expect(progressPercent(sender({ received: 50 }))).toBe(50);
    expect(progressPercent(sender({ received: 99 }))).toBe(99);
    expect(progressPercent(sender({ received: 500 }))).toBe(100);
    expect(progressPercent(sender({ total: 0, received: 5 }))).toBe(0);
    expect(progressPercent(null)).toBe(0);
  });
});

describe('elapsedMs / remainingMs', () => {
  it('is unknown before the start', () => {
    expect(elapsedMs(sender(), 1000)).toBeNull();
    expect(elapsedMs(null, 1000)).toBeNull();
  });

  it('keeps ticking between line acknowledgements', () => {
    expect(elapsedMs(sender({ startTime: 1000, elapsedTime: 500 }), 4000)).toBe(3000);
    expect(elapsedMs(sender({ startTime: 1000, elapsedTime: 5000 }), 3000)).toBe(5000);
  });

  it('freezes at the finish time', () => {
    expect(elapsedMs(sender({ startTime: 1000, finishTime: 8000, received: 100 }), 99999)).toBe(7000);
  });

  it('reports the estimate only while a program is in progress', () => {
    expect(remainingMs(sender({ remainingTime: 0 }))).toBeNull();
    expect(remainingMs(sender({ remainingTime: 12000, received: 10 }))).toBe(12000);
    expect(remainingMs(sender({ remainingTime: 12000, received: 100, finishTime: 5 }))).toBeNull();
  });
});

describe('isFinished', () => {
  it('needs the finish time and all lines acknowledged', () => {
    expect(isFinished(sender({ received: 100, finishTime: 9 }))).toBe(true);
    expect(isFinished(sender({ received: 100 }))).toBe(false);
    expect(isFinished(sender({ received: 50, finishTime: 9 }))).toBe(false);
    expect(isFinished(null)).toBe(false);
  });
});

describe('currentLineText', () => {
  const lines = ['G21', ' G1 X1 ', 'M2'];

  it('takes the 1-based sent line, trimmed', () => {
    expect(currentLineText(lines, 2)).toBe('G1 X1');
    expect(currentLineText(lines, 99)).toBe('M2');
  });

  it('is empty without content or progress', () => {
    expect(currentLineText(null, 2)).toBe('');
    expect(currentLineText(lines, 0)).toBe('');
  });
});
