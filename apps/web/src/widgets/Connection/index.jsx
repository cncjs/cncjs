import classNames from 'classnames';
import get from 'lodash/get';
import reverse from 'lodash/reverse';
import sortBy from 'lodash/sortBy';
import uniq from 'lodash/uniq';
import includes from 'lodash/includes';
import map from 'lodash/map';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import { errorCode, openErrorMessage } from 'app/lib/serialOpenError';
import log from 'app/lib/log';
import machine from 'app/lib/machine';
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
      // Close and reopen the port of a controller that stopped answering (Grbl resets)
      reconnect: () => {
        controller.command('reconnect', (err) => {
          if (err) {
            this.setState({ alertMessage: i18n._('Reconnect failed.') });
          }
        });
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
      'serialport:list': (ports) => {
        log.debug('Received a list of serial ports:', ports);

        this.stopLoading();

        const port = this.config.get('port') || '';

        if (includes(map(ports, 'port'), port)) {
          this.setState(state => ({
            alertMessage: '',
            port: port,
            ports: ports
          }));

          const { autoReconnect, hasReconnected } = this.state;

          if (autoReconnect && !hasReconnected) {
            const { baudrate } = this.state;

            this.setState(state => ({
              hasReconnected: true
            }));
            this.openPort(port, {
              baudrate: baudrate
            });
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
      'serialport:error': (options) => {
        const { port, err } = options;

        this.setState(state => ({
          alertMessage: openErrorMessage(port, errorCode(err)),
          connecting: false,
          connected: false
        }));

        log.error(`Error opening serial port "${port}"`);
      }
    };

    // Open/close of the serial port comes from the shared machine-state store.
    connectionSelection = machine.select(state => state.connection);

    // Server watchdog: the port is open but the controller does not answer (B17.4)
    healthSelection = machine.select(state => state.health);

    onHealthChange = (health) => {
      this.setState({ responding: !health || health.responding !== false });
    };

    onConnectionChange = (connection, prevConnection) => {
      if (connection.isOpen) {
        const { controllerType, port, baudrate } = connection;

        this.setState(state => ({
          alertMessage: '',
          connecting: false,
          connected: true,
          controllerType: controllerType, // Grbl|Marlin|Smoothie|TinyG
          port: port,
          baudrate: baudrate
        }));

        log.debug(`Established a connection to the serial port "${port}"`);
        return;
      }

      log.debug(`The serial port "${prevConnection.port}" is disconected`);

      this.setState(state => ({
        alertMessage: '',
        connecting: false,
        connected: false
      }));

      this.refreshPorts();
    };

    componentDidMount() {
      this.addControllerEvents();
      this.unsubscribeConnection = this.connectionSelection.subscribe(this.onConnectionChange);
      this.unsubscribeHealth = this.healthSelection.subscribe(this.onHealthChange);
      this.refreshPorts();
    }

    componentWillUnmount() {
      this.removeControllerEvents();
      if (this.unsubscribeConnection) {
        this.unsubscribeConnection();
        this.unsubscribeConnection = null;
      }
      if (this.unsubscribeHealth) {
        this.unsubscribeHealth();
        this.unsubscribeHealth = null;
      }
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

      const openConnection = machine.getState().connection;

      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        loading: false,
        connecting: false,
        connected: openConnection.isOpen,
        responding: !machine.getState().health || machine.getState().health.responding !== false,
        ports: [],
        baudrates: reverse(sortBy(uniq(controller.baudrates.concat(defaultBaudrates)))),
        controllerType: openConnection.isOpen ? openConnection.controllerType : controllerType,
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
        hasReconnected: false,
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

    openPort(port, options) {
      const { baudrate } = { ...options };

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
        if (err) {
          this.setState(state => ({
            alertMessage: openErrorMessage(port, errorCode(err)),
            connecting: false,
            connected: false
          }));

          log.error(err);
          return;
        }
      });
    }

    closePort(port = this.state.port) {
      this.setState(state => ({
        connecting: false,
        connected: false
      }));
      controller.closePort(port, (err) => {
        if (err) {
          log.error(err);
          return;
        }

        // Refresh ports
        controller.listPorts();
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
