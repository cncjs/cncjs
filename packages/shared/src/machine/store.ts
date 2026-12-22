import { shareStructure } from './equal';
import { reduceMachineEvent, createInitialMachineState } from './reducer';
import type { MachineEventMap, MachineEventName, MachineState } from './types';

export type Listener<T> = (value: T, prev: T) => void;
export type Unsubscribe = () => void;
export type EqualityFn<T> = (a: T, b: T) => boolean;

export interface Selection<T> {
  get(): T;
  /** Calls `listener` only when the selected value changed according to the equality function. */
  subscribe(listener: Listener<T>): Unsubscribe;
}

export interface MachineStore {
  getState(): MachineState;
  /** Calls `listener` after every state change. */
  subscribe(listener: Listener<MachineState>): Unsubscribe;
  select<T>(selector: (state: MachineState) => T, equalityFn?: EqualityFn<T>): Selection<T>;
  /** Feed a socket event into the store. */
  dispatch<E extends MachineEventName>(eventName: E, ...args: MachineEventMap[E]): void;
  /**
   * Replaces the whole state (a `machine:state` snapshot from the server). Unchanged
   * sub-trees keep their references; nothing is notified when nothing changed.
   */
  replace(next: MachineState): void;
}

export const createMachineStore = (initialState: MachineState = createInitialMachineState()): MachineStore => {
  let state = initialState;
  const listeners = new Set<Listener<MachineState>>();

  const subscribe = (listener: Listener<MachineState>): Unsubscribe => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const setState = (next: MachineState) => {
    if (next === state) {
      return;
    }
    const prev = state;
    state = next;
    // Copy so listeners may unsubscribe while being notified.
    [...listeners].forEach((listener) => listener(next, prev));
  };

  return {
    getState: () => state,
    replace: (next) => setState(shareStructure(state, next)),
    subscribe,
    select: <T>(selector: (s: MachineState) => T, equalityFn: EqualityFn<T> = Object.is): Selection<T> => ({
      get: () => selector(state),
      subscribe: (listener) => {
        let current = selector(state);
        return subscribe((next) => {
          const value = selector(next);
          if (!equalityFn(current, value)) {
            const prev = current;
            current = value;
            listener(value, prev);
          }
        });
      },
    }),
    dispatch: (eventName, ...args) => {
      setState(reduceMachineEvent(state, eventName, ...args));
    },
  };
};
