import React, { PureComponent } from 'react';
import connectMachine from 'app/lib/machine/connectMachine';
import ProbeWidget from './ProbeWidget';
import { mapMachineToProps } from './machineProps';

const ConnectedProbeWidget = connectMachine(mapMachineToProps)(ProbeWidget);

// Widget.jsx keeps a ref to the widget and calls `collapse` / `expand` on it. connectMachine
// does not forward refs, so this thin class is the ref target and delegates to the inner widget.
class ProbeWidgetRef extends PureComponent {
  inner = null;

  collapse = () => {
    if (this.inner) {
      this.inner.collapse();
    }
  };

  expand = () => {
    if (this.inner) {
      this.inner.expand();
    }
  };

  setInner = (node) => {
    this.inner = node;
  };

  render() {
    return <ConnectedProbeWidget {...this.props} innerRef={this.setInner} />;
  }
}

export default ProbeWidgetRef;
