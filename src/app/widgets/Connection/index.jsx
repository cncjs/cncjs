import classNames from 'classnames';
import get from 'lodash/get';
import reverse from 'lodash/reverse';
import sortBy from 'lodash/sortBy';
import uniq from 'lodash/uniq';
import includes from 'lodash/includes';
import map from 'lodash/map';
import PropTypes from 'prop-types';
import pubsub from 'pubsub-js';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import { CONNECTION_STATUS_DISCONNECTED, CONNECTION_STATUS_RESTORING } from 'app/constants';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import WidgetConfig from '../WidgetConfig';
import Connection from './Connection';
import styles from './index.styl';

class ConnectionWidget extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      onFork: PropTypes.func.isRequired,
      onRemove: PropTypes.func.isRequired,
      sortable: PropTypes.object
    };

    // Public methods
    collapse = () => {
      this.setState({ minimized: true });
    };

    expand = () => {
      this.setState({ minimized: false });
    };

    config = new WidgetConfig(this.props.widgetId);

    state = this.getInitialState();

    // Tracks the widget's current Open or Close request to reject duplicates and ignore stale acknowledgements.
    // Cleared on acknowledgement, serial close, disconnect, or widget unmount.
    _pendingRequest = null;

    actions = {
      toggleFullscreen: () => {
        const { minimized, isFullscreen } = this.state;
        this.setState(state => ({
          minimized: isFullscreen ? minimized : false,
          isFullscreen: !isFullscreen
        }));
      },
      toggleMinimized: () => {
        const { minimized } = this.state;
        this.setState(state => ({
          minimized: !minimized
        }));
      },
      clearAlert: () => {
        this.setState(state => ({
          alertMessage: ''
        }));
      },
      changeController: (controllerType) => {
        this.setState(state => ({
          controllerType: controllerType
        }));
      },
      onChangePortOption: (option) => {
        this.setState(state => ({
          alertMessage: '',
          port: option.value
        }));
      },
      onChangeBaudrateOption: (option) => {
        this.setState(state => ({
          alertMessage: '',
          baudrate: option.value
        }));
      },
      toggleAutoReconnect: (event) => {
        const checked = event.target.checked;
        this.setState(state => ({
          autoReconnect: checked
        }));
      },
      toggleRTSCTSFlowControl: (event) => {
        const checked = event.target.checked;
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              rtscts: checked
            }
          }
        }));
      },
      toggleDTRPin: (event) => {
        const checked = event.target.checked;
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                dtr: checked ? true : null, // Set DTR pin to `true` when checked, and to `null` when unchecked
              },
            }
          }
        }));
      },
      setDTR: () => {
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                dtr: true,
              },
            },
          },
        }));
      },
      clearDTR: () => {
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                dtr: false,
              },
            },
          },
        }));
      },
      toggleRTSPin: (event) => {
        const checked = event.target.checked;
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                rts: checked ? true : null, // Set RTS pin to `true` when checked, and to `null` when unchecked
              },
            }
          }
        }));
      },
      setRTS: () => {
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                rts: true,
              },
            },
          },
        }));
      },
      clearRTS: () => {
        this.setState(state => ({
          connection: {
            ...state.connection,
            serial: {
              ...state.connection.serial,
              pin: {
                ...state.connection.serial.pin,
                rts: false,
              },
            },
          },
        }));
      },
      handleRefreshPorts: (event) => {
        this.refreshPorts();
      },
      handleOpenPort: (event) => {
        const { port, baudrate } = this.state;
        this.openPort(port, { baudrate: baudrate });
      },
      handleClosePort: (event) => {
        const { port } = this.state;
        this.closePort(port);
      }
    };

    controllerEvents = {
      'disconnect': () => {
        this._pendingRequest = null;
        this.setState({ connecting: false });
      },
      'connect': () => {
        if (this._initialPortListDeferred) {
          this._initialPortListDeferred = false;
          this.refreshPorts();
        }
      },
      'connection:status': () => {
        this.setState({ connectionStatus: controller.connectionStatus });
      },
      'serialport:list': (ports) => {
        log.debug('Received a list of serial ports:', ports);

        this.stopLoading();

        // Keep the server-reported port as the Close target.
        if (controller.connectionStatus !== CONNECTION_STATUS_DISCONNECTED) {
          this.setState({ ports });
          return;
        }

        const port = this.config.get('port') || '';

        if (includes(map(ports, 'port'), port)) {
          this.setState(state => ({
            alertMessage: '',
            port: port,
            ports: ports
          }));

          // Auto-open only when:
          // - canAutoOpen: startup auto-open is still allowed in this app session.
          // - autoReconnect: "Connect automatically" is enabled.
          // - controller.connected: the client is connected to the server via Socket.IO.
          // - The server has not confirmed a connection and recovery is not pending (checked above).
          // - !this._pendingRequest: no Open or Close request is pending.
          const shouldAutoOpen = controller.canAutoOpen && this.state.autoReconnect &&
            controller.connected && !this._pendingRequest;
          if (shouldAutoOpen) {
            const { baudrate } = this.state;
            controller.canAutoOpen = false;
            this.openPort(port, { baudrate: baudrate });
          }
        } else {
          this.setState(state => ({
            alertMessage: '',
            ports: ports
          }));
        }
      },
      'serialport:change': (options) => {
        const { port, inuse } = options;
        const ports = this.state.ports.map((o) => {
          if (o.port !== port) {
            return o;
          }
          return { ...o, inuse };
        });

        this.setState(state => ({
          ports: ports
        }));
      },
      'serialport:open': (options) => {
        if (this._pendingRequest?.kind === 'close') {
          return;
        }
        const { connectionStatus } = controller;
        if (connectionStatus === CONNECTION_STATUS_DISCONNECTED) {
          return;
        }
        const { controllerType, port, baudrate, inuse } = options;
        const ports = this.state.ports.map((o) => {
          if (o.port !== port) {
            return o;
          }
          return { ...o, inuse };
        });

        this.setState(state => ({
          alertMessage: '',
          connecting: false,
          controllerType: controllerType, // Grbl|Marlin|Smoothie|TinyG
          port: port,
          baudrate: baudrate,
          ports: ports
        }));

        log.debug(`Received an Open report for serial port "${port}"`);
      },
      'serialport:close': (options) => {
        const { port } = options;
        controller.canAutoOpen = false;
        this._pendingRequest = null;

        log.debug(`The serial port "${port}" is disconected`);

        this.setState(state => ({
          alertMessage: '',
          connecting: false
        }));

        if (controller.connected) {
          this.refreshPorts();
        }
      },
      'serialport:error': (options) => {
        const { port } = options;
        // Ignore errors unless they belong to the Open request for this port.
        if (this._pendingRequest?.kind !== 'open') {
          return;
        }
        if (this._pendingRequest.port !== port) {
          return;
        }

        this.setState(state => ({
          alertMessage: i18n._('Error opening serial port \'{{- port}}\'', { port: port }),
          connecting: false
        }));

        log.error(`Error opening serial port "${port}"`);
      }
    };

    componentDidMount() {
      this.addControllerEvents();
      this.subscribe();
      if (controller.connected) {
        this.refreshPorts();
      } else {
        this._initialPortListDeferred = true;
      }
    }

    componentWillUnmount() {
      this.unsubscribe();
      this._pendingRequest = null;
      clearTimeout(this._loadingTimer);
      this.removeControllerEvents();
    }

    componentDidUpdate(prevProps, prevState) {
      const {
        minimized,
        controllerType,
        port,
        baudrate,
        autoReconnect,
        connection
      } = this.state;

      this.config.set('minimized', minimized);
      if (controllerType) {
        this.config.set('controller.type', controllerType);
      }
      if (port) {
        this.config.set('port', port);
      }
      if (baudrate) {
        this.config.set('baudrate', baudrate);
      }
      if (connection) {
        this.config.set('connection.serial.rtscts', get(connection, 'serial.rtscts', false));
        this.config.set('connection.serial.pin.dtr', get(connection, 'serial.pin.dtr', null));
        this.config.set('connection.serial.pin.rts', get(connection, 'serial.pin.rts', null));
      }
      this.config.set('autoReconnect', autoReconnect);
    }

    getInitialState() {
      let controllerType = this.config.get('controller.type');
      if (!includes(controller.loadedControllers, controllerType)) {
        controllerType = controller.loadedControllers[0];
      }

      // Common baud rates
      const defaultBaudrates = [
        250000,
        115200,
        76800,
        57600,
        38400,
        19200,
        9600,
        2400
      ];

      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        loading: false,
        connecting: false,
        connectionStatus: controller.connectionStatus,
        ports: [],
        baudrates: reverse(sortBy(uniq(controller.baudrates.concat(defaultBaudrates)))),
        controllerType: controllerType,
        port: controller.port,
        baudrate: this.config.get('baudrate'),
        connection: {
          serial: {
            rtscts: this.config.get('connection.serial.rtscts'),
            pin: {
              dtr: this.config.get('connection.serial.pin.dtr'),
              rts: this.config.get('connection.serial.pin.rts'),
            },
          }
        },
        autoReconnect: this.config.get('autoReconnect'),
        alertMessage: ''
      };
    }

    addControllerEvents() {
      Object.keys(this.controllerEvents).forEach(eventName => {
        const callback = this.controllerEvents[eventName];
        controller.addListener(eventName, callback);
      });
    }

    removeControllerEvents() {
      Object.keys(this.controllerEvents).forEach(eventName => {
        const callback = this.controllerEvents[eventName];
        controller.removeListener(eventName, callback);
      });
    }

    startLoading() {
      clearTimeout(this._loadingTimer);
      const delay = 5 * 1000; // wait for 5 seconds

      this.setState(state => ({
        loading: true
      }));
      this._loadingTimer = setTimeout(() => {
        this.setState(state => ({
          loading: false
        }));
      }, delay);
    }

    stopLoading() {
      if (this._loadingTimer) {
        clearTimeout(this._loadingTimer);
        this._loadingTimer = null;
      }
      this.setState(state => ({
        loading: false
      }));
    }

    refreshPorts() {
      this.startLoading();
      controller.listPorts();
    }

    pubsubTokens = [];

    subscribe() {
      const tokens = [
        // Published by the workspace's lost serial port banner
        pubsub.subscribe('connection:open', (msg, { port, callback }) => {
          const { baudrate } = this.state;
          this.openPort(port, { baudrate: baudrate }, callback);
        })
      ];
      this.pubsubTokens = this.pubsubTokens.concat(tokens);
    }

    unsubscribe() {
      this.pubsubTokens.forEach((token) => {
        pubsub.unsubscribe(token);
      });
      this.pubsubTokens = [];
    }

    openPort(port, options, callback) {
      // Do not queue Open while Socket.IO is offline or another widget request is pending.
      if (!controller.connected || controller.connectionStatus === CONNECTION_STATUS_RESTORING || this._pendingRequest) {
        if (callback) {
          const error = new Error('Open request was not started');
          error.code = 'PORT_OPEN_BLOCKED';
          callback(error);
        }
        return;
      }
      const { baudrate } = { ...options };
      const request = { kind: 'open', port };
      this._pendingRequest = request;

      this.setState(state => ({
        connecting: true
      }));

      controller.openPort(port, {
        controllerType: this.state.controllerType,
        baudrate: baudrate,
        rtscts: this.state.connection.serial.rtscts,
        pin: {
          dtr: this.state.connection.serial.pin.dtr,
          rts: this.state.connection.serial.pin.rts,
        },
      }, (err) => {
        if (this._pendingRequest !== request) {
          return;
        }
        this._pendingRequest = null;
        if (err) {
          const alertMessage = i18n._('Error opening serial port \'{{- port}}\'', { port: port });
          this.setState({ alertMessage, connecting: false });

          log.error(err);
        } else {
          this.setState({ connecting: false });
        }
        callback?.(err || null);
      });
    }

    closePort(port = this.state.port) {
      if (this._pendingRequest?.kind === 'close') {
        return;
      }
      const request = { kind: 'close' };
      this._pendingRequest = request;
      controller.canAutoOpen = false;
      this.setState({ connecting: false });
      controller.closePort(port, (err) => {
        if (this._pendingRequest !== request) {
          return;
        }
        this._pendingRequest = null;
        if (err) {
          log.error(err);
        } else if (controller.connected) {
          // Refresh ports
          controller.listPorts();
        }
      });
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const state = {
        ...this.state
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Connection widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {i18n._('Connection')}
            </Widget.Title>
            <Widget.Controls className={this.props.sortable.filterClassName}>
              <Widget.Button
                aria-label={minimized ? 'Expand' : 'Collapse'}
                aria-expanded={!minimized}
                disabled={isFullscreen}
                title={minimized ? i18n._('Expand') : i18n._('Collapse')}
                onClick={actions.toggleMinimized}
              >
                <i
                  aria-hidden="true"
                  className={classNames(
                    'fa',
                    'fa-fw',
                    { 'fa-chevron-up': !minimized },
                    { 'fa-chevron-down': minimized }
                  )}
                />
              </Widget.Button>
              <Widget.DropdownButton
                aria-label="More options"
                title={i18n._('More')}
                toggle={<i aria-hidden="true" className="fa fa-ellipsis-v" />}
                onSelect={(eventKey) => {
                  if (eventKey === 'fullscreen') {
                    actions.toggleFullscreen();
                  }
                }}
              >
                <Widget.DropdownMenuItem eventKey="fullscreen">
                  <i
                    aria-hidden="true"
                    className={classNames(
                      'fa',
                      'fa-fw',
                      { 'fa-expand': !isFullscreen },
                      { 'fa-compress': isFullscreen }
                    )}
                  />
                  <Space width="4" />
                  {!isFullscreen ? i18n._('Enter Full Screen') : i18n._('Exit Full Screen')}
                </Widget.DropdownMenuItem>
              </Widget.DropdownButton>
            </Widget.Controls>
          </Widget.Header>
          <Widget.Content
            aria-hidden={minimized}
            className={classNames(
              styles['widget-content'],
              { [styles.hidden]: minimized }
            )}
          >
            <Connection state={state} actions={actions} />
          </Widget.Content>
        </Widget>
      );
    }
}

export default ConnectionWidget;
