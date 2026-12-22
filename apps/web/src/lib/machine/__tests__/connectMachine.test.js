/* eslint-env jest */
import React from 'react';
import { createMachineStore } from '@cncjs-next/shared/machine';
import connectMachine from '../connectMachine';

// No DOM in the Jest environment: drive the HOC lifecycle by hand.
const setup = (mapState, props = {}) => {
  const store = createMachineStore();
  const Inner = () => null;
  const Connected = connectMachine(mapState, store)(Inner);
  const instance = new Connected(props);
  instance.forceUpdate = jest.fn();
  instance.componentDidMount();
  return { store, instance, Inner, Connected };
};

const element = instance => instance.render();

describe('connectMachine', () => {
  it('merges own props with mapped props and forwards everything to the wrapped component', () => {
    const { instance, Inner } = setup(m => ({ workflow: m.workflow.state }), { id: 'a' });
    const el = element(instance);
    expect(el.type).toBe(Inner);
    expect(el.props).toEqual({ id: 'a', workflow: 'idle' });
    expect(React.isValidElement(el)).toBe(true);
  });

  it('re-renders when mapped props change and bails out when they do not', () => {
    const { store, instance } = setup(m => ({ workflow: m.workflow.state }));
    store.dispatch('sender:status', { total: 1 }); // unrelated slice
    expect(instance.forceUpdate).not.toHaveBeenCalled();
    store.dispatch('workflow:state', 'running');
    expect(instance.forceUpdate).toHaveBeenCalledTimes(1);
    expect(element(instance).props.workflow).toBe('running');
  });

  it('keeps the mapped object reference stable on shallow-equal results', () => {
    const { store, instance } = setup(m => ({ pins: m.status ? m.status.pins : null }));
    const first = instance.mapped;
    store.dispatch('workflow:state', 'paused');
    expect(instance.mapped).toBe(first);
  });

  it('passes ownProps to mapStateToProps and recomputes when they change', () => {
    const { instance } = setup((m, own) => ({ label: `${own.prefix}:${m.workflow.state}` }), { prefix: 'a' });
    expect(element(instance).props.label).toBe('a:idle');
    instance.props = { prefix: 'b' };
    expect(element(instance).props.label).toBe('b:idle');
  });

  it('picks up changes that happen between construction and mount', () => {
    const store = createMachineStore();
    const Connected = connectMachine(m => ({ w: m.workflow.state }), store)(() => null);
    const instance = new Connected({});
    instance.forceUpdate = jest.fn();
    store.dispatch('workflow:state', 'running');
    instance.componentDidMount();
    expect(instance.forceUpdate).toHaveBeenCalledTimes(1);
    expect(instance.mapped.w).toBe('running');
  });

  it('unsubscribes on unmount', () => {
    const { store, instance } = setup(m => ({ w: m.workflow.state }));
    instance.componentWillUnmount();
    store.dispatch('workflow:state', 'running');
    expect(instance.forceUpdate).not.toHaveBeenCalled();
  });
});
