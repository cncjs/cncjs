/**
 * Pure model of the console output log: line classification, the line cap and the
 * "follow the newest line" state of the scroll view. No DOM, no socket: unit tested.
 */

export type LineKind = 'sent' | 'ok' | 'recv' | 'error' | 'alarm' | 'info' | 'system';

export interface LogEntry {
  kind: LineKind;
  text: string;
}

export interface LogLine extends LogEntry {
  id: number;
}

/** The log keeps this many lines; older ones are dropped. */
export const LOG_CAP = 1000;

export interface LogState {
  lines: ReadonlyArray<LogLine>;
  nextId: number;
}

export const emptyLog = (): LogState => ({ lines: [], nextId: 1 });

/** Classifies a line received from the controller (`serialport:read`). */
export const classifyReceived = (text: string): LineKind => {
  const line = text.trim();
  if (/^error\b/i.test(line)) {
    return 'error';
  }
  if (/^alarm\b/i.test(line)) {
    return 'alarm';
  }
  if (line === 'ok') {
    return 'ok';
  }
  if (/^\[MSG:/i.test(line) || /^\[(?:HLP|VER|OPT):/i.test(line)) {
    return 'info';
  }
  return 'recv';
};

/** Appends entries and enforces the cap (oldest first out). Never mutates the input state. */
export const appendEntries = (state: LogState, entries: ReadonlyArray<LogEntry>, cap: number = LOG_CAP): LogState => {
  if (entries.length === 0) {
    return state;
  }
  let nextId = state.nextId;
  const added: LogLine[] = entries.map((entry) => ({ ...entry, id: nextId++ }));
  const lines = state.lines.concat(added);
  return { lines: lines.length > cap ? lines.slice(lines.length - cap) : lines, nextId };
};

/** Realtime bytes (reset, overrides, jog cancel) are not printable: show `^X` or `0x85` instead. */
/* eslint-disable no-control-regex */
export const printable = (text: string): string => (
  text.replace(/[\u0000-\u001f\u007f-\u009f]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 ? `^${String.fromCharCode(code + 64)}` : `0x${code.toString(16).toUpperCase()}`;
  })
);
/* eslint-enable no-control-regex */

export interface WriteEvent {
  data: string;
  source?: string;
}

/**
 * Turns a `serialport:write` event into a log entry, or null when it should not be shown.
 * While a program runs the sender streams every program line; those are dropped (they would push all
 * useful output out of the cap and the Run screen shows progress), but manual lines still show.
 */
export const entryForWrite = ({ data, source }: WriteEvent, programRunning: boolean): LogEntry | null => {
  const text = printable(String(data).trim());
  if (!text) {
    return null;
  }
  if (programRunning && source === 'sender') {
    return null;
  }
  return { kind: 'sent', text };
};

/** Turns a `serialport:read` event into a log entry, or null when it should not be shown. */
export const entryForRead = (data: string, programRunning: boolean): LogEntry | null => {
  const text = String(data).trim();
  if (!text) {
    return null;
  }
  const kind = classifyReceived(text);
  // The `ok` of every streamed program line is noise too.
  if (programRunning && kind === 'ok') {
    return null;
  }
  return { kind, text };
};

// --- follow (auto-scroll) state ---------------------------------------------------------------

export interface FollowState {
  /** True while the view sticks to the newest line. */
  following: boolean;
  /** Lines that arrived while the user was scrolled up. */
  unseen: number;
}

export const initialFollow: FollowState = { following: true, unseen: 0 };

/** Distance (px) from the bottom that still counts as "at the bottom". */
export const BOTTOM_TOLERANCE_PX = 24;

export const isAtBottom = (scrollTop: number, clientHeight: number, scrollHeight: number): boolean => (
  scrollHeight - scrollTop - clientHeight <= BOTTOM_TOLERANCE_PX
);

export type FollowAction =
  | { type: 'scroll'; atBottom: boolean }
  | { type: 'lines'; count: number }
  | { type: 'jump' }
  | { type: 'clear' };

/** Auto-scroll pauses when the user scrolls up and resumes when they reach the bottom or jump to the latest line. */
export const followReducer = (state: FollowState, action: FollowAction): FollowState => {
  switch (action.type) {
  case 'scroll':
    if (action.atBottom) {
      return initialFollow;
    }
    return state.following ? { following: false, unseen: 0 } : state;
  case 'lines':
    return state.following || action.count <= 0 ? state : { following: false, unseen: state.unseen + action.count };
  case 'jump':
  case 'clear':
    return initialFollow;
  default:
    return state;
  }
};
