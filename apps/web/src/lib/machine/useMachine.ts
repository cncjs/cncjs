import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { MachineState } from '@cncjs-next/shared/machine';
import machine from './index';

type EqualityFn<T> = (a: T, b: T) => boolean;

interface MachineStoreLike {
  getState(): MachineState;
  subscribe(listener: (state: MachineState) => void): () => void;
}

/**
 * Function-component counterpart of `connectMachine`: subscribes to the machine store
 * through `useSyncExternalStore` and re-renders only when the selected value changes
 * (`Object.is` by default, or `equalityFn`). The selector may return a fresh object on
 * every call as long as `equalityFn` treats equal contents as equal; the previous
 * reference is kept in that case, so the snapshot stays stable.
 *
 *   const state = useMachine(m => m.workflow.state);
 *   const pos = useMachine(m => ({ x: m.status?.mpos?.x, y: m.status?.mpos?.y }), shallowEqual);
 */
export function useMachine<T>(
  selector: (state: MachineState) => T,
  equalityFn: EqualityFn<T> = Object.is,
  store: MachineStoreLike = machine
): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const cache = useRef<{ value: T } | null>(null);

  const subscribe = useCallback((onChange: () => void) => store.subscribe(() => onChange()), [store]);
  const getSnapshot = useCallback((): T => {
    const next = selectorRef.current(store.getState());
    const prev = cache.current;
    if (prev && equalityFn(prev.value, next)) {
      return prev.value;
    }
    cache.current = { value: next };
    return next;
  }, [store, equalityFn]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export default useMachine;
