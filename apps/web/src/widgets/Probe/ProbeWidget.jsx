import get from 'lodash/get';
import includes from 'lodash/includes';
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import { in2mm, mapValueToUnits } from 'app/lib/units';
import WidgetConfig from '../WidgetConfig';
import Probe from './Probe';
import { buildProbeCommands } from './probeCommands';
import RunProbe from './RunProbe';
import {
  // Units
  IMPERIAL_UNITS,
  METRIC_UNITS,
  // Grbl
  GRBL,
  GRBL_ACTIVE_STATE_IDLE,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_IDLE,
  // TinyG
  TINYG,
  TINYG_MACHINE_STATE_READY,
  TINYG_MACHINE_STATE_STOP,
  TINYG_MACHINE_STATE_END,
  // Workflow
  WORKFLOW_STATE_IDLE
} from '../../constants';
import {
  MODAL_NONE,
  MODAL_PREVIEW
} from './constants';
import styles from './index.styl';

class ProbeWidget extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      onFork: PropTypes.func.isRequired,
      onRemove: PropTypes.func.isRequired,
      sortable: PropTypes.object,
      innerRef: PropTypes.func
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
      changeProbeAxis: (value) => {
        this.setState({ probeAxis: value });
      },
      changeProbeCommand: (value) => {
        this.setState({ probeCommand: value });
      },
      toggleUseTLO: () => {
        const { useTLO } = this.state;
        this.setState({ useTLO: !useTLO });
      },
      handleProbeDepthChange: (event) => {
        const probeDepth = event.target.value;
        this.setState({ probeDepth });
      },
      handleProbeFeedrateChange: (event) => {
        const probeFeedrate = event.target.value;
        this.setState({ probeFeedrate });
      },
      handleTouchPlateHeightChange: (event) => {
        const touchPlateHeight = event.target.value;
        this.setState({ touchPlateHeight });
      },
      handleRetractionDistanceChange: (event) => {
        const retractionDistance = event.target.value;
        this.setState({ retractionDistance });
      },
      populateProbeCommands: () => {
        const {
          probeAxis,
          probeCommand,
          useTLO,
          probeDepth,
          probeFeedrate,
          touchPlateHeight,
          retractionDistance
        } = this.state;
        return buildProbeCommands({
          probeAxis,
          probeCommand,
          useTLO,
          probeDepth,
          probeFeedrate,
          touchPlateHeight,
          retractionDistance,
          wcs: this.getWorkCoordinateSystem()
        });
      },
      runProbeCommands: (commands) => {
        controller.command('gcode', commands);
      }
    };

    unitsDidChange = false;

    componentDidMount() {
      if (this.props.innerRef) {
        this.props.innerRef(this);
      }
      // The widget may mount while the machine already reports inches
      this.unitsDidChange = this.state.units !== METRIC_UNITS;
    }

    componentWillUnmount() {
      if (this.props.innerRef) {
        this.props.innerRef(null);
      }
    }

    componentDidUpdate(prevProps, prevState) {
      if (prevProps !== this.props) {
        if (prevProps.port && !this.props.port) {
          // The port was closed
          this.setState({ ...this.getInitialState(this.props) });
          return;
        }
        const { machineUnits } = this.props;
        if (machineUnits && machineUnits !== this.state.units) {
          // Set `this.unitsDidChange` to true if the unit has changed
          this.unitsDidChange = true;
          this.setState(this.getUnitsState(machineUnits));
          return;
        }
      }

      const {
        minimized
      } = this.state;

      this.config.set('minimized', minimized);

      // Do not save config settings if the units did change between in and mm
      if (this.unitsDidChange) {
        this.unitsDidChange = false;
        return;
      }

      const { units, probeCommand, useTLO } = this.state;
      this.config.set('probeCommand', probeCommand);
      this.config.set('useTLO', useTLO);

      let {
        probeDepth,
        probeFeedrate,
        touchPlateHeight,
        retractionDistance
      } = this.state;

      // To save in mm
      if (units === IMPERIAL_UNITS) {
        probeDepth = in2mm(probeDepth);
        probeFeedrate = in2mm(probeFeedrate);
        touchPlateHeight = in2mm(touchPlateHeight);
        retractionDistance = in2mm(retractionDistance);
      }
      this.config.set('probeDepth', Number(probeDepth));
      this.config.set('probeFeedrate', Number(probeFeedrate));
      this.config.set('touchPlateHeight', Number(touchPlateHeight));
      this.config.set('retractionDistance', Number(retractionDistance));
    }

    getUnitsState(units) {
      return {
        units: units,
        probeDepth: mapValueToUnits(this.config.get('probeDepth'), units),
        probeFeedrate: mapValueToUnits(this.config.get('probeFeedrate'), units),
        touchPlateHeight: mapValueToUnits(this.config.get('touchPlateHeight'), units),
        retractionDistance: mapValueToUnits(this.config.get('retractionDistance'), units)
      };
    }

    getInitialState(props = this.props) {
      const initialState = {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        units: METRIC_UNITS,
        modal: {
          name: MODAL_NONE,
          params: {}
        },
        probeAxis: this.config.get('probeAxis', 'Z'),
        probeCommand: this.config.get('probeCommand', 'G38.2'),
        useTLO: this.config.get('useTLO'),
        probeDepth: Number(this.config.get('probeDepth') || 0).toFixed(3) * 1,
        probeFeedrate: Number(this.config.get('probeFeedrate') || 0).toFixed(3) * 1,
        touchPlateHeight: Number(this.config.get('touchPlateHeight') || 0).toFixed(3) * 1,
        retractionDistance: Number(this.config.get('retractionDistance') || 0).toFixed(3) * 1
      };
      if (props.machineUnits && props.machineUnits !== METRIC_UNITS) {
        Object.assign(initialState, this.getUnitsState(props.machineUnits));
      }
      return initialState;
    }

    getWorkCoordinateSystem() {
      return this.props.machineWcs || 'G54';
    }

    canClick() {
      const { port, workflowState, controllerType, controllerState, grblActiveState } = this.props;

      if (!port) {
        return false;
      }
      if (workflowState !== WORKFLOW_STATE_IDLE) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (controllerType === GRBL) {
        const states = [
          GRBL_ACTIVE_STATE_IDLE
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
          SMOOTHIE_ACTIVE_STATE_IDLE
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
          TINYG_MACHINE_STATE_END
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
      const state = {
        ...this.state,
        port: this.props.port,
        controller: {
          type: this.props.controllerType,
          state: this.props.controllerState
        },
        workflow: {
          state: this.props.workflowState
        },
        canClick: this.canClick()
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Probe widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {i18n._('Probe')}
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
            {state.modal.name === MODAL_PREVIEW &&
              <RunProbe state={state} actions={actions} />}
            <Probe
              state={state}
              actions={actions}
            />
          </Widget.Content>
        </Widget>
      );
    }
}

export default ProbeWidget;
