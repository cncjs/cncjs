import classNames from 'classnames';
import includes from 'lodash/includes';
import get from 'lodash/get';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import { isJobLockingClientCommands } from 'app/lib/client-command-lock';
import i18n from 'app/lib/i18n';
import WidgetConfig from '../WidgetConfig';
import Spindle from './Spindle';
import {
  // Grbl
  GRBL,
  GRBL_ACTIVE_STATE_IDLE,
  GRBL_ACTIVE_STATE_HOLD,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_IDLE,
  SMOOTHIE_ACTIVE_STATE_HOLD,
  // TinyG
  TINYG,
  TINYG_MACHINE_STATE_READY,
  TINYG_MACHINE_STATE_STOP,
  TINYG_MACHINE_STATE_END,
  TINYG_MACHINE_STATE_HOLD,
  // Workflow
  WORKFLOW_STATE_PAUSED,
} from '../../constants';
import styles from './index.styl';

class SpindleWidget extends PureComponent {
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
        this.setState({
          minimized: isFullscreen ? minimized : false,
          isFullscreen: !isFullscreen
        });
      },
      toggleMinimized: () => {
        const { minimized } = this.state;
        this.setState({ minimized: !minimized });
      },
      handleSpindleSpeedChange: (event) => {
        const spindleSpeed = Number(event.target.value) || 0;
        this.setState({ spindleSpeed: spindleSpeed });
      }
    };

    controllerEvents = {
      'serialport:open': (options) => {
        const { port } = options;
        this.setState({ port: port });
      },
      'serialport:close': (options) => {
        const initialState = this.getInitialState();
        this.setState({ ...initialState });
      },
      'sender:status': (status) => {
        this.setState({
          sender: {
            status: status
          }
        });
      },
      'workflow:state': (workflowState) => {
        this.setState(state => ({
          workflow: {
            state: workflowState
          }
        }));
      },
      'controller:state': (type, state) => {
        // Grbl
        if (type === GRBL) {
          const { parserstate } = { ...state };
          const { modal = {} } = { ...parserstate };

          this.setState({
            controller: {
              type: type,
              state: state,
              modal: {
                spindle: modal.spindle || '',
                coolant: modal.coolant || ''
              }
            }
          });
        }

        // Marlin
        if (type === MARLIN) {
          const { modal = {} } = { ...state };

          this.setState({
            controller: {
              type: type,
              state: state,
              modal: {
                spindle: modal.spindle || '',
                coolant: modal.coolant || ''
              }
            }
          });
        }

        // Smoothie
        if (type === SMOOTHIE) {
          const { parserstate } = { ...state };
          const { modal = {} } = { ...parserstate };

          this.setState({
            controller: {
              type: type,
              state: state,
              modal: {
                spindle: modal.spindle || '',
                coolant: modal.coolant || ''
              }
            }
          });
        }

        // TinyG
        if (type === TINYG) {
          const { sr } = { ...state };
          const { modal = {} } = { ...sr };

          this.setState({
            controller: {
              type: type,
              state: state,
              modal: {
                spindle: modal.spindle || '',
                coolant: modal.coolant || ''
              }
            }
          });
        }
      }
    };

    componentDidMount() {
      this.addControllerEvents();
    }

    componentWillUnmount() {
      this.removeControllerEvents();
    }

    componentDidUpdate(prevProps, prevState) {
      const {
        minimized,
        spindleSpeed
      } = this.state;

      this.config.set('minimized', minimized);
      this.config.set('speed', spindleSpeed);
    }

    getInitialState() {
      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        port: controller.port,
        controller: {
          type: controller.type,
          state: controller.state,
          modal: {
            spindle: '',
            coolant: ''
          }
        },
        workflow: {
          state: controller.workflow.state
        },
        sender: {
          status: controller.sender.status
        },
        spindleSpeed: this.config.get('speed', 1000)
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

    canClick() {
      const { port, workflow, sender } = this.state;
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;

      if (!port) {
        return false;
      }
      // The server refuses line commands from clients while a job is running, and while it is
      // paused for anything but an M6 tool change (see app/lib/client-command-lock.js)
      if (isJobLockingClientCommands(workflow.state, sender.status)) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      // At an M6 pause, a line command would still be queued behind the program lines the
      // controller holds until it reports idle (the server refuses it until then). A held spindle
      // is stopped with the spindle stop toggle instead (see canToggleSpindleStop).
      const isProgramPaused = (workflow.state === WORKFLOW_STATE_PAUSED);
      if (controllerType === GRBL) {
        const activeState = get(controllerState, 'status.activeState');
        const states = isProgramPaused ? [
          GRBL_ACTIVE_STATE_IDLE
        ] : [
          GRBL_ACTIVE_STATE_IDLE,
          GRBL_ACTIVE_STATE_HOLD
        ];
        if (!includes(states, activeState)) {
          return false;
        }
      }
      if (controllerType === MARLIN) {
        // Marlin does not have machine state
      }
      if (controllerType === SMOOTHIE) {
        const activeState = get(controllerState, 'status.activeState');
        const states = isProgramPaused ? [
          SMOOTHIE_ACTIVE_STATE_IDLE
        ] : [
          SMOOTHIE_ACTIVE_STATE_IDLE,
          SMOOTHIE_ACTIVE_STATE_HOLD
        ];
        if (!includes(states, activeState)) {
          return false;
        }
      }
      if (controllerType === TINYG) {
        const machineState = get(controllerState, 'sr.machineState');
        const states = [
          TINYG_MACHINE_STATE_READY,
          TINYG_MACHINE_STATE_STOP,
          TINYG_MACHINE_STATE_END,
          ...(isProgramPaused ? [] : [TINYG_MACHINE_STATE_HOLD])
        ];
        if (!includes(states, machineState)) {
          return false;
        }
      }

      return true;
    }

    /**
     * @brief Checks whether the spindle can be stopped or restored with the Grbl spindle stop toggle (realtime 0x9E), which Grbl only accepts in the Hold state.
     * @return true when connected to Grbl and Grbl reports Hold
     */
    canToggleSpindleStop() {
      const { port } = this.state;
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;

      if (!port || controllerType !== GRBL) {
        return false;
      }

      return get(controllerState, 'status.activeState') === GRBL_ACTIVE_STATE_HOLD;
    }

    /**
     * @brief Checks whether the spindle output is off although the parser state still has it on, which is the case while the Grbl spindle stop toggle is active.
     * @return true when Grbl is in Hold, the program has the spindle on (M3/M4), and Grbl's accessory state reports no spindle output
     */
    isSpindleStopped() {
      const controllerState = this.state.controller.state;
      const spindle = this.state.controller.modal.spindle;

      if (!this.canToggleSpindleStop() || !includes(['M3', 'M4'], spindle)) {
        return false;
      }

      // The accessory state (A:) is a Grbl v1.1 field that comes with the override report (Ov:);
      // without it (Grbl v0.9, or before the first override report) the spindle output is unknown.
      const accessoryState = get(controllerState, 'status.accessoryState');
      if (typeof accessoryState !== 'string') {
        return false;
      }

      // A:S (CW) or A:C (CCW) appears while the spindle output is enabled
      return !(/[SC]/).test(accessoryState);
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const state = {
        ...this.state,
        canClick: this.canClick(),
        canToggleSpindleStop: this.canToggleSpindleStop(),
        isSpindleStopped: this.isSpindleStopped()
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Spindle widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {i18n._('Spindle')}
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
                  } else if (eventKey === 'fork') {
                    this.props.onFork();
                  } else if (eventKey === 'remove') {
                    this.props.onRemove();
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
          <Widget.Content
            aria-hidden={minimized}
            className={classNames(
              styles['widget-content'],
              { [styles.hidden]: minimized }
            )}
          >
            <Spindle
              state={state}
              actions={actions}
            />
          </Widget.Content>
        </Widget>
      );
    }
}

export default SpindleWidget;
