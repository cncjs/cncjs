/* eslint-env jest */
import { formatDateTime, formatDuration, formatISODateTime } from '../index';

// 2026-12-01 07:24:09 local time
const ts = new Date(2026, 11, 1, 7, 24, 9).getTime();
const afternoon = new Date(2026, 11, 1, 15, 5, 0).getTime();

describe('formatDateTime', () => {
  it('matches moment lll/LLL in en', () => {
    expect(formatDateTime(ts, 'short', 'en')).toBe('Dec 1, 2026 7:24 AM');
    expect(formatDateTime(afternoon, 'short', 'en')).toBe('Dec 1, 2026 3:05 PM');
    expect(formatDateTime(ts, 'long', 'en')).toBe('December 1, 2026 7:24 AM');
  });

  it('matches moment lll/LLL in de', () => {
    expect(formatDateTime(afternoon, 'short', 'de')).toBe('1. Dez. 2026 15:05');
    expect(formatDateTime(afternoon, 'long', 'de')).toBe('1. Dezember 2026 15:05');
    expect(formatDateTime(ts, 'short', 'de')).toBe('1. Dez. 2026 07:24');
  });

  it('handles invalid dates and unknown locales', () => {
    expect(formatDateTime('nonsense')).toBe('Invalid date');
    expect(formatDateTime(ts, 'short', 'xx-invalid-locale-tag-')).toBe('Dec 1, 2026 7:24 AM');
  });
});

describe('formatISODateTime', () => {
  it('formats local time', () => {
    expect(formatISODateTime(ts)).toBe('2026-12-01 07:24:09');
  });
  it('returns a dash for empty values', () => {
    expect(formatISODateTime(0)).toBe('–');
    expect(formatISODateTime(undefined as any)).toBe('–');
  });
});

describe('formatDuration', () => {
  it('formats HH:mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00:00');
    expect(formatDuration(25000)).toBe('00:00:25');
    expect(formatDuration(3723000)).toBe('01:02:03');
    expect(formatDuration(90000000)).toBe('25:00:00');
  });
});
