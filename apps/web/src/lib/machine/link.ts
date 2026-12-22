export type MachineSource = 'local' | 'server';

export interface MachineLinkState {
  /** Where the store's state comes from: reduced locally from legacy events, or `machine:state` snapshots. */
  source: MachineSource;
  /** Last applied `machine:state` seq (-1: none yet, always -1 for `local`). */
  seq: number;
}

/** Observable `{source, seq}` the Inspector shows. Tiny on purpose; not part of the machine state. */
export interface MachineLink {
  get(): MachineLinkState;
  set(next: MachineLinkState): void;
  subscribe(listener: (state: MachineLinkState) => void): () => void;
}

export const createMachineLink = (): MachineLink => {
  let current: MachineLinkState = { source: 'local', seq: -1 };
  const listeners = new Set<(state: MachineLinkState) => void>();
  return {
    get: () => current,
    set: (next) => {
      if (next.source === current.source && next.seq === current.seq) {
        return;
      }
      current = next;
      [...listeners].forEach((listener) => listener(current));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
