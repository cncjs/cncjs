import isNumber from 'lodash/isNumber';
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import i18n from 'app/lib/i18n';
import controller from 'app/lib/controller';
import ensurePositiveNumber from 'app/lib/ensure-positive-number';
import connectMachine from 'app/lib/machine/connectMachine';
import mapMachineToProps from './mapMachineToProps';
import connectWidgetRef from '../Grbl/connectWidgetRef';
import WidgetConfig from '../WidgetConfig';
import Marlin from './Marlin';
import Controller from './Controller';
import {
  MARLIN
} from '../../constants';
import {
  MODAL_NONE,
  MODAL_CONTROLLER
} from './constants';
import styles from './index.styl';

class MarlinWidgetView extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      innerRef: PropTypes.func,
      // from the machine store
      machineIsOpen: PropTypes.bool,
      port: PropTypes.string,
      openControllerType: PropTypes.string,
      controllerType: PropTypes.string,
      controllerState: PropTypes.any,
      controllerSettings: PropTypes.any,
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
        this.setState({
          minimized: isFullscreen ? minimized : false,
          isFullscreen: !isFullscreen
        });
      },
      toggleMinimized: () => {
        const { minimized } = this.state;
        this.setState({ minimized: !minimized });
      },
      openModal: (name = MODAL_NONE, params = {}) => {
        this.setState({
          modal: {
            name: name,
            params: params
          }
        });
      },
      closeModal: () => {
        this.setState({
          modal: {
            name: MODAL_NONE,
            params: {}
          }
        });
      },
      updateModalParams: (params = {}) => {
        this.setState({
          modal: {
            ...this.state.modal,
            params: {
              ...this.state.modal.params,
              ...params
            }
          }
        });
      },
      toggleHeaterControl: () => {
        const expanded = this.state.panel.heaterControl.expanded;

        this.setState({
          panel: {
            ...this.state.panel,
            heaterControl: {
              ...this.state.panel.heaterControl,
              expanded: !expanded
            }
          }
        });
      },
      toggleStatusReports: () => {
        const expanded = this.state.panel.statusReports.expanded;

        this.setState({
          panel: {
            ...this.state.panel,
            statusReports: {
              ...this.state.panel.statusReports,
              expanded: !expanded
            }
          }
        });
      },
      toggleModalGroups: () => {
        const expanded = this.state.panel.modalGroups.expanded;

        this.setState({
          panel: {
            ...this.state.panel,
            modalGroups: {
              ...this.state.panel.modalGroups,
              expanded: !expanded
            }
          }
        });
      },
      changeExtruderTemperature: (event) => {
        const value = event.target.value;
        if (typeof value === 'string' && value.trim() === '') {
          this.setState(state => ({
            heater: {
              ...state.heater,
              extruder: value
            }
          }));
        } else {
          this.setState(state => ({
            heater: {
              ...state.heater,
              extruder: ensurePositiveNumber(value)
            }
          }));
        }
      },
      changeHeatedBedTemperature: (event) => {
        const value = event.target.value;
        if (typeof value === 'string' && value.trim() === '') {
          this.setState(state => ({
            heater: {
              ...state.heater,
              heatedBed: value
            }
          }));
        } else {
          this.setState(state => ({
            heater: {
              ...state.heater,
              heatedBed: ensurePositiveNumber(value)
            }
          }));
        }
      }
    };

    componentDidMount() {
      if (this.props.innerRef) {
        this.props.innerRef(this);
      }
    }

    componentWillUnmount() {
      if (this.props.innerRef) {
        this.props.innerRef(null);
      }
    }

    componentDidUpdate(prevProps, prevState) {
      // Same reset the old `serialport:close` handler did
      if (prevProps.machineIsOpen && !this.props.machineIsOpen) {
        this.setState({ ...this.getInitialState() });
        return;
      }

      const {
        minimized,
        panel,
        heater
      } = this.state;

      this.config.set('minimized', minimized);
      this.config.set('panel.heaterControl.expanded', panel.heaterControl.expanded);
      this.config.set('panel.statusReports.expanded', panel.statusReports.expanded);
      this.config.set('panel.modalGroups.expanded', panel.modalGroups.expanded);
      if (isNumber(heater.extruder)) {
        this.config.set('heater.extruder', heater.extruder);
      }
      if (isNumber(heater.heatedBed)) {
        this.config.set('heater.heatedBed', heater.heatedBed);
      }
    }

    getInitialState() {
      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        modal: {
          name: MODAL_NONE,
          params: {}
        },
        panel: {
          heaterControl: {
            expanded: this.config.get('panel.heaterControl.expanded')
          },
          statusReports: {
            expanded: this.config.get('panel.statusReports.expanded')
          },
          modalGroups: {
            expanded: this.config.get('panel.modalGroups.expanded')
          }
        },
        heater: {
          extruder: this.config.get('heater.extruder', 0),
          heatedBed: this.config.get('heater.heatedBed', 0)
        }
      };
    }

    // Ready when the open port runs Marlin; without an open port, when Marlin is the only
    // loaded controller (or the controller lib already reports Marlin)
    isReady() {
      const { machineIsOpen, openControllerType } = this.props;
      if (machineIsOpen) {
        return openControllerType === MARLIN;
      }
      return (controller.loadedControllers.length === 1) || (controller.type === MARLIN);
    }

    canClick() {
      const { port, controllerType: type } = this.props;

      if (!port) {
        return false;
      }
      if (type !== MARLIN) {
        return false;
      }

      return true;
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isReady = this.isReady();
      const { controllerType, controllerState, controllerSettings, port } = this.props;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const state = {
        ...this.state,
        isReady,
        port,
        controller: {
          type: controllerType,
          state: controllerState,
          settings: controllerSettings
        },
        canClick: this.canClick()
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Marlin widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              Marlin
            </Widget.Title>
            <Widget.Controls className={this.props.sortable.filterClassName}>
              {isReady && (
                <Widget.Button
                  aria-label="Marlin controller info"
                  onClick={(event) => {
                    actions.openModal(MODAL_CONTROLLER);
                  }}
                >
                  <i aria-hidden="true" className="fa fa-info" />
                </Widget.Button>
              )}
              {isReady && (
                <Widget.DropdownButton
                  aria-label="Marlin commands"
                  toggle={<i aria-hidden="true" className="fa fa-th-large" />}
                >
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('M105')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Get Extruder Temperature (M105)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('M114')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Get Current Position (M114)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('M115')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Get Firmware Version and Capabilities (M115)')}
                  </Widget.DropdownMenuItem>
                </Widget.DropdownButton>
              )}
              {isReady && (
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
                      { 'fa-chevron-up': !minimized },
                      { 'fa-chevron-down': minimized }
                    )}
                  />
                </Widget.Button>
              )}
              <Widget.DropdownButton
                aria-label="More options"
                title={i18n._('More')}
                toggle={<i aria-hidden="true" className="fa fa-ellipsis-v" />}
                onSelect={(eventKey) => {
                  if (eventKey === 'fullscreen') {
                    actions.toggleFullscreen();
                  } else if (eventKey === 'fork') {
                    this.props.onFork();
                  } else if (eventKey === 'remove') {
                    this.props.onRemove();
                  }
                }}
              >
                <Widget.DropdownMenuItem eventKey="fullscreen" disabled={!isReady}>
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
                <Widget.DropdownMenuItem eventKey="fork">
                  <i aria-hidden="true" className="fa fa-fw fa-code-fork" />
                  <Space width="4" />
                  {i18n._('Fork Widget')}
                </Widget.DropdownMenuItem>
                <Widget.DropdownMenuItem eventKey="remove">
                  <i aria-hidden="true" className="fa fa-fw fa-times" />
                  <Space width="4" />
                  {i18n._('Remove Widget')}
                </Widget.DropdownMenuItem>
              </Widget.DropdownButton>
            </Widget.Controls>
          </Widget.Header>
          {isReady && (
            <Widget.Content
              aria-hidden={minimized}
              className={classNames(
                styles['widget-content'],
                { [styles.hidden]: minimized }
              )}
            >
              {state.modal.name === MODAL_CONTROLLER &&
                <Controller state={state} actions={actions} />}
              <Marlin
                state={state}
                actions={actions}
              />
            </Widget.Content>
          )}
        </Widget>
      );
    }
}

const ConnectedMarlinWidget = connectMachine(mapMachineToProps)(MarlinWidgetView);

export default connectWidgetRef(ConnectedMarlinWidget);

// Exported for unit tests
export { MarlinWidgetView };
