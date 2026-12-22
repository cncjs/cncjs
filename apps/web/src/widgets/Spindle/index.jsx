import classNames from 'classnames';
import includes from 'lodash/includes';
import get from 'lodash/get';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import mapMachineToProps from './mapMachineToProps';
import connectWidgetRef from './connectWidgetRef';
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
  WORKFLOW_STATE_RUNNING,
} from '../../constants';
import styles from './index.styl';

class SpindleWidgetView extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      innerRef: PropTypes.func,
      // from the machine store
      machineIsOpen: PropTypes.bool,
      port: PropTypes.string,
      controllerType: PropTypes.string,
      controllerState: PropTypes.any,
      grblActiveState: PropTypes.string,
      workflowState: PropTypes.string,
      modalSpindle: PropTypes.string,
      modalCoolant: PropTypes.oneOfType([PropTypes.string, PropTypes.array]),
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
        spindleSpeed: this.config.get('speed', 1000)
      };
    }

    canClick() {
      const { port, workflowState, controllerType, controllerState, grblActiveState } = this.props;

      if (!port) {
        return false;
      }
      if (workflowState === WORKFLOW_STATE_RUNNING) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (controllerType === GRBL) {
        const states = [
          GRBL_ACTIVE_STATE_IDLE,
          GRBL_ACTIVE_STATE_HOLD
        ];
        if (!includes(states, grblActiveState)) {
          return false;
        }
      }
      if (controllerType === MARLIN) {
        // Marlin does not have machine state
      }
      if (controllerType === SMOOTHIE) {
        const activeState = get(controllerState, 'status.activeState');
        const states = [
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
          TINYG_MACHINE_STATE_HOLD
        ];
        if (!includes(states, machineState)) {
          return false;
        }
      }

      return true;
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const { modalSpindle, modalCoolant } = this.props;
      const state = {
        ...this.state,
        controller: {
          modal: {
            spindle: modalSpindle,
            coolant: modalCoolant
          }
        },
        canClick: this.canClick()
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

const ConnectedSpindleWidget = connectMachine(mapMachineToProps)(SpindleWidgetView);

export default connectWidgetRef(ConnectedSpindleWidget);

// Exported for unit tests
export { SpindleWidgetView };
