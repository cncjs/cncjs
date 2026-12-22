import { useSyncExternalStore } from 'react';
import {
  normalizeKeypadConfig,
  type KeypadConfig,
  type KeypadDevice,
  type KeypadLearnResult,
  type KeypadStatus,
} from '@cncjs-next/shared/keypad';
import api from 'app/api';
import controller, { typedController } from 'app/lib/controller';

export interface KeypadState {
  loaded: boolean;
  /** The last REST failure, `null` when everything is fine. */
  error: string | null;
  config: KeypadConfig;
  status: KeypadStatus | null;
  devices: KeypadDevice[];
}

let state: KeypadState = {
  loaded: false, error: null, config: normalizeKeypadConfig({}), status: null, devices: [],
};
const listeners = new Set<() => void>();
let bound = false;
let loading = false;

const set = (patch: Partial<KeypadState>): void => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

const messageOf = (res: unknown): string => {
  const body = (res as { body?: { message?: string } } | undefined)?.body;
  return (body && body.message) || (res instanceof Error ? res.message : 'Request failed');
};

const bind = (): void => {
  if (bound) {
    return;
  }
  bound = true;
  typedController.addListener('keypad:status', (status) => set({ status }));
  // `.cncrc` changes made by another client or by hand
  typedController.addListener('config:change', (config) => {
    if (config && typeof config === 'object') {
      set({ config: normalizeKeypadConfig((config as Record<string, unknown>).keypad) });
    }
  });
};

const refresh = async (): Promise<void> => {
  if (loading) {
    return;
  }
  loading = true;
  try {
    const res = await api.keypad.get();
    set({ loaded: true, error: null, config: res.body.config, status: res.body.status });
  } catch (res) {
    set({ error: messageOf(res) });
  } finally {
    loading = false;
  }
};

const refreshDevices = async (): Promise<void> => {
  try {
    const res = await api.keypad.devices();
    set({ devices: res.body.devices });
  } catch (res) {
    set({ error: messageOf(res) });
  }
};

/** Saves the given fields; resolves `true` when the server accepted them. */
const save = async (patch: Partial<KeypadConfig>): Promise<boolean> => {
  try {
    const res = await api.keypad.update(patch);
    set({ loaded: true, error: null, config: res.body.config, status: res.body.status });
    return true;
  } catch (res) {
    set({ error: messageOf(res) });
    return false;
  }
};

/** Resolves with the next key press of the keypad (the key triggers no action meanwhile). */
const learn = (): Promise<KeypadLearnResult> => new Promise((resolve, reject) => {
  const { socket } = controller as { socket: { connected: boolean; emit: (...args: unknown[]) => void } | null };
  if (!socket || !socket.connected) {
    reject(new Error('Not connected'));
    return;
  }
  socket.emit('keypad:learn', (err: { code?: string } | null, result?: KeypadLearnResult) => {
    if (err || !result) {
      reject(err || new Error('No key'));
    } else {
      resolve(result);
    }
  });
});

const cancelLearn = (): void => {
  const { socket } = controller as { socket: { emit: (...args: unknown[]) => void } | null };
  if (socket) {
    socket.emit('keypad:learn:cancel');
  }
};

const subscribe = (listener: () => void): (() => void) => {
  bind();
  listeners.add(listener);
  if (!state.loaded) {
    void refresh();
  }
  return () => {
    listeners.delete(listener);
  };
};

export const keypadStore = {
  get: (): KeypadState => state,
  subscribe,
  refresh,
  refreshDevices,
  save,
  learn,
  cancelLearn,
};

export const useKeypad = (): KeypadState => useSyncExternalStore(subscribe, keypadStore.get);
