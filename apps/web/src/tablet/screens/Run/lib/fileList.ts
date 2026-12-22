import type { ServerFileEntry } from 'app/lib/server-files';
import { type KeyValueStorage, getBrowserStorage, readItem, writeItem } from '../../../lib/storage';

export type SortKey = 'date' | 'name' | 'size';
export type SortDir = 'asc' | 'desc';

export interface SortOrder {
  key: SortKey;
  dir: SortDir;
}

export const SORT_KEY = 'cncjs.tablet.runFileSort';
export const RECENT_KEY = 'cncjs.tablet.runFileRecent';
export const RECENT_LIMIT = 5;
/** The list renders this many rows first and grows by one page per "Show more", so hundreds of files stay light. */
export const PAGE_SIZE = 50;

export const DEFAULT_ORDER: SortOrder = { key: 'date', dir: 'desc' };

/** The direction a key starts with when it is picked: newest and biggest first, names A to Z. */
export const defaultDir = (key: SortKey): SortDir => (key === 'name' ? 'asc' : 'desc');

/** Picking the active key flips its direction, picking another key starts with that key's default direction. */
export const pickSort = (current: SortOrder, key: SortKey): SortOrder => (
  current.key === key
    ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: defaultDir(key) }
);

const compareName = (a: ServerFileEntry, b: ServerFileEntry): number => (
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
);

const time = (file: ServerFileEntry): number => {
  const value = Date.parse(file.mtime);
  return Number.isNaN(value) ? 0 : value;
};

/** Sorts a copy; ties fall back to the name so the order is stable between refreshes. */
export const sortFiles = (files: ServerFileEntry[], order: SortOrder): ServerFileEntry[] => {
  const sign = order.dir === 'asc' ? 1 : -1;
  return files.slice().sort((a, b) => {
    let diff = 0;
    if (order.key === 'date') {
      diff = time(a) - time(b);
    } else if (order.key === 'size') {
      diff = a.size - b.size;
    } else {
      diff = compareName(a, b);
    }
    return diff !== 0 ? sign * diff : compareName(a, b);
  });
};

export const readSortOrder = (storage: KeyValueStorage | null = getBrowserStorage()): SortOrder => {
  try {
    const parsed = JSON.parse(readItem(storage, SORT_KEY) || 'null');
    if (parsed && ['date', 'name', 'size'].includes(parsed.key) && ['asc', 'desc'].includes(parsed.dir)) {
      return { key: parsed.key, dir: parsed.dir };
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_ORDER;
};

export const writeSortOrder = (order: SortOrder, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, SORT_KEY, JSON.stringify(order));
};

/** Names of the recently opened files, newest first. */
export const readRecent = (storage: KeyValueStorage | null = getBrowserStorage()): string[] => {
  try {
    const parsed = JSON.parse(readItem(storage, RECENT_KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((name): name is string => typeof name === 'string').slice(0, RECENT_LIMIT * 2)
      : [];
  } catch {
    return [];
  }
};

/** Moves `name` to the front. More than shown are kept so files that are briefly missing do not lose their place. */
export const rememberRecent = (name: string, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  if (!name) {
    return;
  }
  const next = [name, ...readRecent(storage).filter((entry) => entry !== name)].slice(0, RECENT_LIMIT * 2);
  writeItem(storage, RECENT_KEY, JSON.stringify(next));
};

/** The recent names that still exist on the server, in recency order, at most RECENT_LIMIT. */
export const recentFiles = (files: ServerFileEntry[], recent: string[]): ServerFileEntry[] => {
  const byName = new Map(files.map((file) => [file.name, file]));
  const result: ServerFileEntry[] = [];
  recent.forEach((name) => {
    const file = byName.get(name);
    if (file && result.length < RECENT_LIMIT) {
      result.push(file);
    }
  });
  return result;
};
