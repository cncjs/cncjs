import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import i18n from 'app/lib/i18n';
import controller from 'app/lib/controller';
import connectMachine from 'app/lib/machine/connectMachine';
import mapMachineToProps from './mapMachineToProps';
import connectWidgetRef from './connectWidgetRef';
import WidgetConfig from '../WidgetConfig';
import Grbl from './Grbl';
import Controller from './Controller';
import {
  GRBL
} from '../../constants';
import {
  MODAL_NONE,
  MODAL_CONTROLLER
} from './constants';
import styles from './index.styl';

class GrblWidgetView extends PureComponent {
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
      status: PropTypes.object,
      modalGroups: PropTypes.object,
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
      toggleQueueReports: () => {
        const expanded = this.state.panel.queueReports.expanded;

        this.setState({
          panel: {
            ...this.state.panel,
            queueReports: {
              ...this.state.panel.queueReports,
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
        panel
      } = this.state;

      this.config.set('minimized', minimized);
      this.config.set('panel.queueReports.expanded', panel.queueReports.expanded);
      this.config.set('panel.statusReports.expanded', panel.statusReports.expanded);
      this.config.set('panel.modalGroups.expanded', panel.modalGroups.expanded);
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
          queueReports: {
            expanded: this.config.get('panel.queueReports.expanded')
          },
          statusReports: {
            expanded: this.config.get('panel.statusReports.expanded')
          },
          modalGroups: {
            expanded: this.config.get('panel.modalGroups.expanded')
          }
        }
      };
    }

    // Ready when the open port runs Grbl; without an open port, when Grbl is the only
    // loaded controller (or the controller lib already reports Grbl)
    isReady() {
      const { machineIsOpen, openControllerType } = this.props;
      if (machineIsOpen) {
        return openControllerType === GRBL;
      }
      return (controller.loadedControllers.length === 1) || (controller.type === GRBL);
    }

    canClick() {
      const { port, controllerType: type } = this.props;

      if (!port) {
        return false;
      }
      if (type !== GRBL) {
        return false;
      }

      return true;
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isReady = this.isReady();
      const { controllerType, controllerState, controllerSettings, status, modalGroups } = this.props;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const state = {
        ...this.state,
        isReady,
        controller: {
          type: controllerType,
          state: controllerState,
          settings: controllerSettings
        },
        status,
        modalGroups,
        canClick: this.canClick()
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Grbl widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              Grbl
            </Widget.Title>
            <Widget.Controls className={this.props.sortable.filterClassName}>
              {isReady && (
                <Widget.Button
                  aria-label="Grbl controller info"
                  onClick={(event) => {
                    actions.openModal(MODAL_CONTROLLER);
                  }}
                >
                  <i aria-hidden="true" className="fa fa-info" />
                </Widget.Button>
              )}
              {isReady && (
                <Widget.DropdownButton
                  aria-label="Grbl commands"
                  toggle={<i aria-hidden="true" className="fa fa-th-large" />}
                >
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.write('?')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Status Report (?)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$C')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Check G-code Mode ($C)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.command('homing')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Homing ($H)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.command('unlock')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Kill Alarm Lock ($X)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.command('sleep')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Sleep ($SLP)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem divider />
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Help ($)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$$')}
                    disabled={!state.canClick}
                  >
                    {i18n._('Settings ($$)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$#')}
                    disabled={!state.canClick}
                  >
                    {i18n._('View G-code Parameters ($#)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$G')}
                    disabled={!state.canClick}
                  >
                    {i18n._('View G-code Parser State ($G)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$I')}
                    disabled={!state.canClick}
                  >
                    {i18n._('View Build Info ($I)')}
                  </Widget.DropdownMenuItem>
                  <Widget.DropdownMenuItem
                    onSelect={() => controller.writeln('$N')}
                    disabled={!state.canClick}
                  >
                    {i18n._('View Startup Blocks ($N)')}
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
              <Grbl
                state={state}
                actions={actions}
              />
            </Widget.Content>
          )}
        </Widget>
      );
    }
}

const ConnectedGrblWidget = connectMachine(mapMachineToProps)(GrblWidgetView);

export default connectWidgetRef(ConnectedGrblWidget);

// Exported for unit tests
export { GrblWidgetView };
