import fixtures from './fixtures/grbl.json';
import { createMachineStore } from '../store';

const run = (fixtures as any).run;

describe('createMachineStore', () => {
  it('notifies subscribers on change only and supports unsubscribe', () => {
    const store = createMachineStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.dispatch('workflow:state', 'idle');
    expect(listener).not.toHaveBeenCalled();
    store.dispatch('workflow:state', 'running');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().workflow.state).toBe('running');
    unsubscribe();
    store.dispatch('workflow:state', 'paused');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('select() only fires when the selected value changes', () => {
    const store = createMachineStore();
    const listener = jest.fn();
    const sel = store.select((s) => s.status?.activeState ?? null);
    sel.subscribe(listener);
    store.dispatch('controller:state', 'Grbl', run.state);
    expect(listener).toHaveBeenLastCalledWith('Run', null);
    store.dispatch('workflow:state', 'running'); // unrelated
    store.dispatch('controller:state', 'Grbl', { ...run.state, status: { ...run.state.status, ln: 43 } });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(sel.get()).toBe('Run');
  });

  it('select() honours a custom equality function', () => {
    const store = createMachineStore();
    const listener = jest.fn();
    store.select((s) => ({ w: s.workflow.state }), (a, b) => a.w === b.w).subscribe(listener);
    store.dispatch('workflow:state', 'running');
    store.dispatch('workflow:state', 'running');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('allows unsubscribing from inside a listener', () => {
    const store = createMachineStore();
    const calls: string[] = [];
    const off = store.subscribe(() => {
 calls.push('a'); off();
});
    store.subscribe(() => calls.push('b'));
    store.dispatch('workflow:state', 'running');
    store.dispatch('workflow:state', 'idle');
    expect(calls).toEqual(['a', 'b', 'b']);
  });
});

describe('createMachineStore#replace', () => {
  it('shares unchanged sub-trees and stays silent for an equal state', () => {
    const store = createMachineStore();
    store.dispatch('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    store.dispatch('controller:settings', 'Grbl', run.settings);
    store.dispatch('controller:state', 'Grbl', run.state);
    const before = store.getState();
    const listener = jest.fn();
    store.subscribe(listener);

    store.replace(JSON.parse(JSON.stringify(before)));
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);

    const next = JSON.parse(JSON.stringify(before));
    next.workflow.state = 'paused';
    store.replace(next);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe(before.status);
    expect(store.getState().settings).toBe(before.settings);
    expect(store.getState().workflow.state).toBe('paused');
  });
});
