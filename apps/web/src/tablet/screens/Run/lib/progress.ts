export interface ProgressInput {
  total: number;
  sent: number;
  received: number;
  startTime: number;
  finishTime: number;
  elapsedTime: number;
  remainingTime: number;
}

export { formatDuration } from 'app/lib/gcode-sim/format';

/** Completed share in whole percent, driven by acknowledged lines (what the machine has accepted). */
export const progressPercent = (input: Pick<ProgressInput, 'total' | 'received'> | null): number => {
  if (!input || !(input.total > 0)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.floor((input.received / input.total) * 100)));
};

export const isFinished = (input: ProgressInput | null): boolean => (
  !!input && input.total > 0 && input.finishTime > 0 && input.received >= input.total
);

/** Elapsed time: frozen at the finish time, otherwise ticking from the start (the server only updates per line). */
export const elapsedMs = (input: ProgressInput | null, now: number): number | null => {
  if (!input || !(input.startTime > 0)) {
    return null;
  }
  if (input.finishTime > 0) {
    return input.finishTime - input.startTime;
  }
  return Math.max(input.elapsedTime, now - input.startTime);
};

/** Server estimate; null before there is one (first second) and once the program ended. */
export const remainingMs = (input: ProgressInput | null): number | null => {
  if (!input || isFinished(input) || !(input.remainingTime > 0)) {
    return null;
  }
  return input.remainingTime;
};

/** Text of the line the sender is working on (1-based `sent`), trimmed; '' when unknown. */
export const currentLineText = (lines: string[] | null, sent: number): string => {
  if (!lines || !(sent > 0)) {
    return '';
  }
  const text = lines[Math.min(sent, lines.length) - 1];
  return text ? text.trim() : '';
};
