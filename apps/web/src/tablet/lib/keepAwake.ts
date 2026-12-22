/**
 * Keeps the screen on (Screen Wake Lock API) while a job runs or a jog key is held, so the tablet's
 * screen timeout never blanks the UI in the middle of a motion. Feature-detected: browsers without
 * the API (or where it is unavailable) just keep their normal timeout.
 */

/** `ui`: the person asked for the screen to stay on while the tablet UI is open (Settings). */
export type ActivityKind = 'hold' | 'job' | 'ui';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

export interface WakeLockHost {
  request: () => Promise<WakeLockSentinelLike>;
  isVisible: () => boolean;
}

const counts: Record<ActivityKind, number> = { hold: 0, job: 0, ui: 0 };
let sentinel: WakeLockSentinelLike | null = null;
let requesting = false;
let host: WakeLockHost | null | undefined;

const defaultHost = (): WakeLockHost | null => {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  const wakeLock = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
  if (!wakeLock || typeof wakeLock.request !== 'function') {
    return null;
  }
  return {
    request: () => wakeLock.request('screen'),
    isVisible: () => document.visibilityState !== 'hidden',
  };
};

const getHost = (): WakeLockHost | null => {
  if (host === undefined) {
    host = defaultHost();
  }
  return host;
};

const wanted = () => counts.hold + counts.job + counts.ui > 0;

const sync = (): void => {
  const h = getHost();
  if (!h) {
    return;
  }
  if (!wanted()) {
    if (sentinel) {
      const s = sentinel;
      sentinel = null;
      s.release().catch(() => undefined);
    }
    return;
  }
  if (sentinel || requesting || !h.isVisible()) {
    return;
  }
  requesting = true;
  h.request()
    .then((s) => {
      requesting = false;
      if (!wanted()) {
        s.release().catch(() => undefined);
        return;
      }
      sentinel = s;
      // The browser releases the lock when the page is hidden; it is requested again on return.
      s.addEventListener?.('release', () => {
        if (sentinel === s) {
          sentinel = null;
        }
      });
    })
    .catch(() => {
      // Denied (battery saver, permissions policy): not fatal, the screen simply may time out.
      requesting = false;
    });
};

/** Marks an activity as running; returns the function that ends it (idempotent). */
export const beginActivity = (kind: ActivityKind): (() => void) => {
  counts[kind] += 1;
  sync();
  let ended = false;
  return () => {
    if (ended) {
      return;
    }
    ended = true;
    counts[kind] = Math.max(0, counts[kind] - 1);
    sync();
  };
};

/** True while any jog key is held (the shell uses it to swallow the Android back gesture). */
export const isHoldActive = (): boolean => counts.hold > 0;

/** Idempotent switch for state-driven activity (a job running). */
export const setActivity = (kind: ActivityKind, active: boolean): void => {
  counts[kind] = active ? 1 : 0;
  sync();
};

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      sync();
    }
  });
}

/** Test hook: replaces the host and resets all state. */
export const resetKeepAwakeForTests = (nextHost: WakeLockHost | null): void => {
  counts.hold = 0;
  counts.job = 0;
  counts.ui = 0;
  sentinel = null;
  requesting = false;
  host = nextHost;
};
