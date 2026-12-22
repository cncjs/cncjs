import React from 'react';
import machine, { machineLink, type MachineLinkState, type MachineState } from 'app/lib/machine';

/** True when the URL hash query contains `debug=machine`, e.g. `#/workspace?debug=machine`. */
export const isMachineInspectorEnabled = (hash: string = typeof window === 'undefined' ? '' : window.location.hash): boolean => {
  const index = hash.indexOf('?');
  if (index < 0) {
    return false;
  }
  return new URLSearchParams(hash.slice(index + 1)).get('debug') === 'machine';
};

interface State {
  machineState: MachineState;
  collapsed: boolean;
  link: MachineLinkState;
}

/** Dev aid: fixed overlay that shows the live machine store as JSON. */
class MachineStateInspector extends React.Component<{}, State> {
  state: State = { machineState: machine.getState(), collapsed: false, link: machineLink.get() };

  private unsubscribe: (() => void) | null = null;

  private unsubscribeLink: (() => void) | null = null;

  handleLinkChange = (link: MachineLinkState) => {
    this.setState({ link });
  };

  handleChange = (machineState: MachineState) => {
    this.setState({ machineState });
  };

  componentDidMount() {
    this.unsubscribe = machine.subscribe(this.handleChange);
    this.handleChange(machine.getState());
    this.unsubscribeLink = machineLink.subscribe(this.handleLinkChange);
    this.handleLinkChange(machineLink.get());
  }

  componentWillUnmount() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeLink?.();
    this.unsubscribeLink = null;
  }

  render() {
    const { machineState, collapsed, link } = this.state;
    return (
      <div
        data-testid="machine-state-inspector"
        style={{
          position: 'fixed',
          right: 8,
          bottom: 8,
          zIndex: 10000,
          width: collapsed ? 'auto' : 380,
          maxHeight: '60vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--color-surface)',
          color: 'var(--color-text)',
          border: '1px solid var(--color-border-strong)',
          borderRadius: 4,
          boxShadow: '0 2px 8px var(--color-divider-subtle)',
          fontSize: 12,
        }}
      >
        <button
          type="button"
          onClick={() => this.setState({ collapsed: !collapsed })}
          style={{
            padding: '4px 8px',
            textAlign: 'left',
            cursor: 'pointer',
            background: 'var(--color-widget-header-bg)',
            color: 'var(--color-text)',
            border: 0,
            borderBottom: collapsed ? 0 : '1px solid var(--color-border)',
          }}
        >
          {collapsed ? '▸' : '▾'} Machine State
          {machineState.status ? ` (${machineState.status.activeState})` : ''}
        </button>
        <div
          data-testid="machine-state-source"
          data-source={link.source}
          data-seq={link.seq}
          style={{ padding: '2px 8px', borderBottom: collapsed ? 0 : '1px solid var(--color-border)' }}
        >
          source: {link.source}{link.source === 'server' ? ` · seq ${link.seq}` : ''}
        </div>
        {!collapsed && (
          <pre
            data-testid="machine-state-json"
            style={{
              margin: 0,
              padding: 8,
              overflow: 'auto',
              fontFamily: 'monospace',
              userSelect: 'text',
            }}
          >
            {JSON.stringify(machineState, null, 2)}
          </pre>
        )}
      </div>
    );
  }
}

export default MachineStateInspector;
