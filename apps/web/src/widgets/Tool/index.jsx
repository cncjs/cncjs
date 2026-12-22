import React, { PureComponent } from 'react';
import connectMachine from 'app/lib/machine/connectMachine';
import ToolWidget from './ToolWidget';
import { mapMachineToToolProps } from './machineProps';

const ConnectedToolWidget = connectMachine(mapMachineToToolProps)(ToolWidget);

// Widget.jsx keeps a ref to the widget and calls `collapse` / `expand` on it. connectMachine
// does not forward refs, so this thin class is the ref target and delegates to the inner widget.
class ToolWidgetRef extends PureComponent {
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
    return <ConnectedToolWidget {...this.props} innerRef={this.setInner} />;
  }
}

export default ToolWidgetRef;
