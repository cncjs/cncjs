import React from 'react';
import i18n from 'app/lib/i18n';
import { openErrorMessage } from 'app/lib/serialOpenError';
import classNames from '../lib/cx';
import { BAUDRATES, type ConnectionViewState, type TabletConnection } from '../lib/connection';
import { InlineMessage, SegmentedControl, Sheet, TouchButton } from '../ui';
import styles from './ConnectSheet.styl';

interface ConnectSheetProps {
  open: boolean;
  onClose: () => void;
  connection: TabletConnection;
  /** Open port from the machine-state store (empty when closed). */
  openPort: string;
  isOpen: boolean;
}

interface ConnectSheetState {
  view: ConnectionViewState;
}

/** Quick baud choices; the saved rate is added when it is not among them. */
const QUICK_BAUDRATES = [250000, 115200, 57600, 9600];

class ConnectSheet extends React.Component<ConnectSheetProps, ConnectSheetState> {
  state: ConnectSheetState = { view: this.props.connection.getState() };

  private unsubscribe: (() => void) | null = null;

  componentDidMount() {
    this.unsubscribe = this.props.connection.subscribe((view) => this.setState({ view }));
    this.setState({ view: this.props.connection.getState() });
  }

  componentDidUpdate(prev: ConnectSheetProps) {
    // Refresh the list each time the sheet opens so a freshly plugged USB port shows up.
    if (this.props.open && !prev.open) {
      this.props.connection.refresh();
    }
  }

  componentWillUnmount() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private renderPorts() {
    const { connection } = this.props;
    const { view } = this.state;
    return (
      <>
        <div className={styles.row}>
          <h3 className={styles.heading}>{i18n._('Serial port')}</h3>
          <TouchButton
            variant="ghost"
            icon="refresh"
            disabled={view.loading}
            data-testid="tablet-connect-refresh"
            onClick={() => connection.refresh()}
          >
            {view.loading ? i18n._('Searching') : i18n._('Refresh')}
          </TouchButton>
        </div>

        {view.ports.length === 0 ? (
          <InlineMessage tone="info" data-testid="tablet-connect-empty">
            {view.loading
              ? i18n._('Looking for serial ports')
              : i18n._('No serial ports found. Check the USB cable, then press Refresh.')}
          </InlineMessage>
        ) : (
          <div className={styles.ports} role="radiogroup" aria-label={i18n._('Serial port')}>
            {view.ports.map((port) => {
              const selected = port.port === view.selectedPort;
              return (
                <button
                  key={port.port}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={classNames(styles.port, { [styles.selected]: selected })}
                  data-testid="tablet-connect-port"
                  data-port={port.port}
                  onClick={() => connection.selectPort(port.port)}
                >
                  <span className={styles.portName}>{port.port}</span>
                  <span className={styles.portMeta}>
                    {port.inuse ? i18n._('Already open on the server, will attach') : (port.manufacturer || '')}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <h3 className={styles.heading}>{i18n._('Baud rate')}</h3>
        <SegmentedControl
          aria-label={i18n._('Baud rate')}
          data-testid="tablet-connect-baud"
          value={view.baudrate}
          options={Array.from(new Set([...QUICK_BAUDRATES, view.baudrate].filter((b) => BAUDRATES.includes(b))))
            .sort((a, b) => b - a)
            .map((b) => ({ value: b, label: String(b) }))}
          onChange={(baudrate) => connection.setBaudrate(baudrate)}
        />

        <div className={styles.controller}>
          <span className={styles.controllerLabel}>{i18n._('Controller')}</span>
          <strong data-testid="tablet-connect-controller">Grbl</strong>
        </div>

        {view.error && (
          <InlineMessage tone="danger" data-testid="tablet-connect-error">
            {openErrorMessage(view.error, view.errorCode)}
          </InlineMessage>
        )}
      </>
    );
  }

  render() {
    const { open, onClose, connection, isOpen, openPort } = this.props;
    const { view } = this.state;

    return (
      <Sheet
        open={open}
        onClose={onClose}
        title={i18n._('Connection')}
        data-testid="tablet-connect-sheet"
        footer={isOpen ? (
          <TouchButton
            size="lg" fullWidth variant="secondary"
            icon="close" data-testid="tablet-connect-close" onClick={() => connection.close()}
          >
            {i18n._('Disconnect')}
          </TouchButton>
        ) : (
          <TouchButton
            size="lg"
            fullWidth
            variant="primary"
            icon="plug"
            disabled={!view.selectedPort || view.connecting}
            data-testid="tablet-connect-open"
            onClick={() => connection.open()}
          >
            {view.connecting ? i18n._('Connecting') : i18n._('Connect')}
          </TouchButton>
        )}
      >
        {isOpen ? (
          <InlineMessage tone="ok" title={i18n._('Connected')} data-testid="tablet-connect-status">
            {i18n._('{{- port}} at {{- baudrate}} baud', { port: openPort, baudrate: view.baudrate })}
          </InlineMessage>
        ) : this.renderPorts()}
      </Sheet>
    );
  }
}

export default ConnectSheet;
