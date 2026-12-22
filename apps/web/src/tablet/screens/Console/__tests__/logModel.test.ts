/* eslint-env jest */
import {
  LOG_CAP,
  appendEntries,
  classifyReceived,
  emptyLog,
  entryForRead,
  entryForWrite,
  followReducer,
  initialFollow,
  isAtBottom,
  printable,
} from '../logModel';

describe('classifyReceived', () => {
  it.each([
    ['ok', 'ok'],
    ['error:9', 'error'],
    ['error: Cannot run console command: a G-code program is running.', 'error'],
    ['ALARM:1', 'alarm'],
    ['[MSG:Caution: Unlocked]', 'info'],
    ['$110=500.000', 'recv'],
    ['<Idle|MPos:0.000,0.000,0.000|FS:0,0>', 'recv'],
    ['  ok  ', 'ok'],
    ['okay then', 'recv'],
  ])('%s -> %s', (text, kind) => {
    expect(classifyReceived(text)).toBe(kind);
  });
});

describe('appendEntries', () => {
  it('assigns increasing ids and does not mutate', () => {
    const a = emptyLog();
    const b = appendEntries(a, [{ kind: 'sent', text: '$$' }, { kind: 'ok', text: 'ok' }]);
    expect(a.lines).toHaveLength(0);
    expect(b.lines.map((l) => l.id)).toEqual([1, 2]);
    expect(appendEntries(b, [{ kind: 'recv', text: 'x' }]).lines[2].id).toBe(3);
  });

  it('returns the same state for no entries', () => {
    const a = emptyLog();
    expect(appendEntries(a, [])).toBe(a);
  });

  it('keeps only the newest lines at the cap', () => {
    const entries = Array.from({ length: LOG_CAP + 25 }, (_, i) => ({ kind: 'recv' as const, text: `l${i}` }));
    const log = appendEntries(emptyLog(), entries);
    expect(log.lines).toHaveLength(LOG_CAP);
    expect(log.lines[0].text).toBe('l25');
    expect(log.lines[LOG_CAP - 1].text).toBe(`l${LOG_CAP + 24}`);
    expect(log.nextId).toBe(LOG_CAP + 26);
  });

  it('honours a custom cap across calls', () => {
    let log = emptyLog();
    for (let i = 0; i < 5; i++) {
      log = appendEntries(log, [{ kind: 'recv', text: String(i) }], 3);
    }
    expect(log.lines.map((l) => l.text)).toEqual(['2', '3', '4']);
  });
});

describe('write and read filtering', () => {
  it('shows manual and feeder lines, trimmed', () => {
    expect(entryForWrite({ data: '$X\n', source: 'client' }, false)).toEqual({ kind: 'sent', text: '$X' });
    expect(entryForWrite({ data: 'G0 X1\n', source: 'feeder' }, true)).toEqual({ kind: 'sent', text: 'G0 X1' });
  });

  it('drops streamed program lines only while a program runs', () => {
    expect(entryForWrite({ data: 'G1 X1\n', source: 'sender' }, true)).toBeNull();
    expect(entryForWrite({ data: 'G1 X1\n', source: 'sender' }, false)).not.toBeNull();
  });

  it('drops blank writes and reads', () => {
    expect(entryForWrite({ data: '\n' }, false)).toBeNull();
    expect(entryForRead('  ', false)).toBeNull();
  });

  it('drops ok while a program runs but keeps errors', () => {
    expect(entryForRead('ok', true)).toBeNull();
    expect(entryForRead('ok', false)).toEqual({ kind: 'ok', text: 'ok' });
    expect(entryForRead('error:20', true)).toEqual({ kind: 'error', text: 'error:20' });
  });
});

describe('follow state', () => {
  it('follows by default and counts nothing', () => {
    expect(followReducer(initialFollow, { type: 'lines', count: 5 })).toBe(initialFollow);
  });

  it('pauses when scrolled up and counts unseen lines', () => {
    let state = followReducer(initialFollow, { type: 'scroll', atBottom: false });
    expect(state).toEqual({ following: false, unseen: 0 });
    state = followReducer(state, { type: 'lines', count: 3 });
    state = followReducer(state, { type: 'lines', count: 2 });
    expect(state).toEqual({ following: false, unseen: 5 });
    expect(followReducer(state, { type: 'scroll', atBottom: false })).toBe(state);
  });

  it('resumes at the bottom, on jump and on clear', () => {
    const paused = { following: false, unseen: 4 };
    expect(followReducer(paused, { type: 'scroll', atBottom: true })).toEqual(initialFollow);
    expect(followReducer(paused, { type: 'jump' })).toEqual(initialFollow);
    expect(followReducer(paused, { type: 'clear' })).toEqual(initialFollow);
  });

  it('ignores empty line batches', () => {
    const paused = { following: false, unseen: 1 };
    expect(followReducer(paused, { type: 'lines', count: 0 })).toBe(paused);
  });

  it('isAtBottom allows a small tolerance', () => {
    expect(isAtBottom(900, 100, 1000)).toBe(true);
    expect(isAtBottom(890, 100, 1000)).toBe(true);
    expect(isAtBottom(800, 100, 1000)).toBe(false);
  });
});

describe('printable', () => {
  it('renders realtime bytes readably', () => {
    expect(printable('\x18')).toBe('^X');
    expect(printable('\x85')).toBe('0x85');
    expect(printable('$X')).toBe('$X');
    expect(entryForWrite({ data: '\x18', source: 'client' }, false)).toEqual({ kind: 'sent', text: '^X' });
  });
});
