import React, { PureComponent } from 'react';

// Widget.jsx keeps a ref to the widget and calls collapse()/expand() on it. connectMachine does not
// forward refs, so the returned class stays the ref target and delegates to the connected view,
// which hands itself over through the `innerRef` prop.
const connectWidgetRef = (ConnectedView) => {
  class WidgetRef extends PureComponent {
    view = null;

    collapse = () => {
      if (this.view) {
        this.view.collapse();
      }
    };

    expand = () => {
      if (this.view) {
        this.view.expand();
      }
    };

    render() {
      return (
        <ConnectedView
          {...this.props}
          innerRef={(node) => {
            this.view = node;
          }}
        />
      );
    }
  }

  return WidgetRef;
};

export default connectWidgetRef;
