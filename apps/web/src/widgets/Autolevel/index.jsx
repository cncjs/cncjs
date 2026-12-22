import React, { PureComponent } from 'react';
import connectMachine from 'app/lib/machine/connectMachine';
import AutolevelWidget from './AutolevelWidget';
import { mapMachineToProps } from '../Probe/machineProps';

const ConnectedAutolevelWidget = connectMachine(mapMachineToProps)(AutolevelWidget);

// Widget.jsx keeps a ref to the widget and calls `collapse` / `expand` on it. connectMachine
// does not forward refs, so this thin class is the ref target and delegates to the inner widget.
class AutolevelWidgetRef extends PureComponent {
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
    return <ConnectedAutolevelWidget {...this.props} innerRef={this.setInner} />;
  }
}

export default AutolevelWidgetRef;
