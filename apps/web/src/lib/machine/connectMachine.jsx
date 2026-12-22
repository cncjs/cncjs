import React from 'react';
import machine from './index';

const hasOwn = Object.prototype.hasOwnProperty;

const shallowEqual = (a, b) => {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) {
    return false;
  }
  return keysA.every(key => hasOwn.call(b, key) && Object.is(a[key], b[key]));
};

/**
 * Connects a (class) component to the machine store. React 15 compatible.
 *
 *   connectMachine((machine, ownProps) => ({ activeState: machine.status?.activeState }))(Widget)
 *
 * The mapped props are merged over the own props. The component re-renders only when the
 * mapped props are shallow-different (or the own props change).
 */
const connectMachine = (mapStateToProps, store = machine) => (WrappedComponent) => {
  class ConnectMachine extends React.Component {
    static displayName = `connectMachine(${WrappedComponent.displayName || WrappedComponent.name || 'Component'})`;

    static WrappedComponent = WrappedComponent;

    constructor(props) {
      super(props);
      this.machineState = store.getState();
      this.mapped = mapStateToProps(this.machineState, props);
    }

    componentDidMount() {
      this.unsubscribe = store.subscribe(this.handleChange);
      // The store may have changed between construction and mount.
      this.handleChange(store.getState());
    }

    componentWillUnmount() {
      if (this.unsubscribe) {
        this.unsubscribe();
        this.unsubscribe = null;
      }
    }

    // Keep the previous object when nothing changed so the wrapped props stay referentially stable.
    map(machineState, props) {
      const next = mapStateToProps(machineState, props);
      return shallowEqual(this.mapped, next) ? this.mapped : next;
    }

    handleChange = (machineState) => {
      this.machineState = machineState;
      const next = this.map(machineState, this.props);
      if (next !== this.mapped) {
        this.mapped = next;
        this.forceUpdate();
      }
    };

    render() {
      // Memoized on the last machine state and the own props: idempotent, so safe to run in render
      // (and under StrictMode's double render).
      this.mapped = this.map(this.machineState, this.props);
      return <WrappedComponent {...this.props} {...this.mapped} />;
    }
  }

  return ConnectMachine;
};

export default connectMachine;
