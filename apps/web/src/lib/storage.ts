/** Minimal key/value storage (the subset of `Storage` the tablet code needs). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The browser's localStorage, or null when it is unavailable or throws on access
 * (private windows, blocked site data, sandboxed frames).
 */
export const getBrowserStorage = (): KeyValueStorage | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
};

export const readItem = (storage: KeyValueStorage | null, key: string): string | null => {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
};

export const writeItem = (storage: KeyValueStorage | null, key: string, value: string): boolean => {
  try {
    if (!storage) {
      return false;
    }
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

export const removeItem = (storage: KeyValueStorage | null, key: string): void => {
  try {
    if (storage) {
      storage.removeItem(key);
    }
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
};

/** In-memory storage for tests and as a fallback. */
export const createMemoryStorage = (initial: Record<string, string> = {}): KeyValueStorage => {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
};
