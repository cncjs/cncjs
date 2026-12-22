import { getBrowserStorage, readItem, writeItem, type KeyValueStorage } from '../../lib/storage';

/** Reads a JSON array of strings; anything else (missing, corrupt, wrong type) yields []. */
export const loadStringList = (key: string, storage: KeyValueStorage | null = getBrowserStorage()): string[] => {
  const raw = readItem(storage, key);
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

export const saveStringList = (key: string, list: ReadonlyArray<string>, storage: KeyValueStorage | null = getBrowserStorage()): boolean => (
  writeItem(storage, key, JSON.stringify(list))
);
