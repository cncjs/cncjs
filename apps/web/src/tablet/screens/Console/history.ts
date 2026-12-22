/** Command history of the console input: last 50 commands per device, newest last. */

export const HISTORY_KEY = 'cncjs.tablet.console.history';
export const HISTORY_LIMIT = 50;

/** Adds a command. Blank commands are ignored; an older identical entry moves to the newest position. */
export const pushHistory = (list: ReadonlyArray<string>, command: string, limit: number = HISTORY_LIMIT): string[] => {
  const text = command.trim();
  if (!text) {
    return list.slice(-limit);
  }
  const next = list.filter((item) => item !== text);
  next.push(text);
  return next.slice(-limit);
};

/**
 * Moves the recall cursor. `cursor` is an index into the list or null (= the draft, i.e. not recalling).
 * direction -1 goes to an older command, +1 to a newer one; going past the newest returns null (the draft).
 */
export const stepHistory = (length: number, cursor: number | null, direction: -1 | 1): number | null => {
  if (length === 0) {
    return null;
  }
  if (direction < 0) {
    return cursor === null ? length - 1 : Math.max(0, cursor - 1);
  }
  if (cursor === null) {
    return null;
  }
  return cursor + 1 >= length ? null : cursor + 1;
};
