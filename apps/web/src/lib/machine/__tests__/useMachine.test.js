/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createMachineStore } from '@cncjs-next/shared/machine';
import { useMachine } from '../useMachine';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const shallowEqual = (a, b) => a.state === b.state && a.total === b.total;

const mount = (store, selector, equalityFn) => {
  const renders = [];
  const Probe = () => {
    const value = useMachine(selector, equalityFn, store);
    renders.push(value);
    return null;
  };
  let renderer;
  act(() => {
    renderer = TestRenderer.create(<Probe />);
  });
  return { renders, renderer };
};

describe('useMachine', () => {
  it('returns the selected value and re-renders when it changes', () => {
    const store = createMachineStore();
    const { renders } = mount(store, m => m.workflow.state);
    expect(renders).toEqual(['idle']);
    act(() => {
      store.dispatch('workflow:state', 'running');
    });
    expect(renders).toEqual(['idle', 'running']);
  });

  it('does not re-render for unrelated slices', () => {
    const store = createMachineStore();
    const { renders } = mount(store, m => m.workflow.state);
    act(() => {
      store.dispatch('sender:status', { total: 1, sp: 'x' });
    });
    expect(renders).toHaveLength(1);
  });

  it('keeps the snapshot stable for fresh-object selectors with an equality function', () => {
    const store = createMachineStore();
    const { renders } = mount(store, m => ({ state: m.workflow.state, total: (m.sender ? m.sender.total : 0) }), shallowEqual);
    const first = renders[0];
    act(() => {
      store.dispatch('sender:status', { total: 0, sp: 'x' });
    });
    expect(renders.length).toBe(1);
    act(() => {
      store.dispatch('workflow:state', 'paused');
    });
    expect(renders[renders.length - 1].state).toBe('paused');
    expect(renders[renders.length - 1]).not.toBe(first);
  });

  it('unsubscribes on unmount', () => {
    const store = createMachineStore();
    const { renders, renderer } = mount(store, m => m.workflow.state);
    act(() => {
      renderer.unmount();
    });
    act(() => {
      store.dispatch('workflow:state', 'running');
    });
    expect(renders).toEqual(['idle']);
  });
});
