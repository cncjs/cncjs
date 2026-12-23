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
import ProbeDialog from './ProbeDialog';
import RunProbe from './RunProbe';
import Wizard from './Wizard';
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
  MODAL_PREVIEW,
  PROBE_MODE_MANUAL,
  PROBE_MODE_WIZARD,
  PROBE_STATUS_FAILED,
  PROBE_STATUS_IDLE,
  PROBE_STATUS_RUNNING,
  PROBE_STATUS_STOPPING,
  PROBE_STATUS_SUCCEEDED
} from './constants';
import styles from './index.styl';

/**
 * @brief Checks whether a probe run is going on.
 * @param run - the state of the run
 * @return true from the start until the machine has stopped
 */
const isBusy = ({ status }) => [PROBE_STATUS_RUNNING, PROBE_STATUS_STOPPING].includes(status);

class ProbeWidget extends PureComponent {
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
      changeMode: (mode) => {
        this.setState({ mode });
      },
      toggleDirection: () => {
        const { isDirectionReversed } = this.state;
        this.setState({ isDirectionReversed: !isDirectionReversed });
      },
      populateProbeCommands: () => {
        return buildProbeCommands({
          ...this.state,
          controllerType: this.state.controller.type,
          wcs: this.getWorkCoordinateSystem()
        });
      },
      runProbeCommands: (commands) => {
        const request = { operation: 'manual', lines: commands };
        this.setState({ dialogRequest: request });
        this.actions.runProbeRequest(request);
      },
      // Shows what the request does, for the user to start it
      openProbeDialog: (request) => {
        this.setState({ dialogRequest: request, run: { status: PROBE_STATUS_IDLE } });
      },
      // Shows the run that is going on, e.g. after the page was reloaded
      openRunDialog: () => {
        this.setState(({ run }) => ({ dialogRequest: run.request }));
      },
      // The user has read the result, so the widget does not show it again
      closeProbeDialog: () => {
        this.setState({ dialogRequest: null });
        this.actions.dismissRun();
      },
      // Forgets a finished run
      dismissRun: () => {
        this.setState(({ run }) => (isBusy(run) ? {} : { run: { status: PROBE_STATUS_IDLE } }));
      },
      // The progress and the result come with the probe:state event. The callback also reports a request
      // that the server has refused.
      runProbeRequest: (request) => {
        this.setState({ run: { status: PROBE_STATUS_RUNNING, request } });
        controller.command('probe:run', request, (err) => {
          if (err && !this.isUnmounted) {
            this.setState(({ run }) => (isBusy(run) ? { run: { ...run, status: PROBE_STATUS_FAILED, message: err.message } } : {}));
          }
        });
      },
      stopProbe: () => {
        controller.command('probe:stop');
      }
    };

    isUnmounted = false;

    controllerEvents = {
      'serialport:open': (options) => {
        const { port } = options;
        this.setState({ port: port });
      },
      'serialport:close': (options) => {
        const initialState = this.getInitialState();
        this.setState(({ run }) => ({
          ...initialState,
          // Tell the user when the connection was closed during a run
          run: isBusy(run)
            ? { ...run, status: PROBE_STATUS_FAILED, message: i18n._('The connection was closed.') }
            : run
        }));
      },
      'probe:state': (run) => {
        this.setState({ run });
      },
      'workflow:state': (workflowState) => {
        this.setState(state => ({
          workflow: {
            state: workflowState
          }
        }));
      },
      'controller:state': (type, state) => {
        let units = this.state.units;

        // Grbl
        if (type === GRBL) {
          const { parserstate } = { ...state };
          const { modal = {} } = { ...parserstate };
          units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || units;
        }

        // Marlin
        if (type === MARLIN) {
          const { modal = {} } = { ...state };
          units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || units;
        }

        // Smoothie
        if (type === SMOOTHIE) {
          const { parserstate } = { ...state };
          const { modal = {} } = { ...parserstate };
          units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || units;
        }

        // TinyG
        if (type === TINYG) {
          const { sr } = { ...state };
          const { modal = {} } = { ...sr };
          units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || units;
        }

        if (this.state.units !== units) {
          // Set `this.unitsDidChange` to true if the unit has changed
          this.unitsDidChange = true;
        }

        this.setState({
          units: units,
          controller: {
            type: type,
            state: state
          },
          probeDepth: mapValueToUnits(this.config.get('probeDepth'), units),
          probeFeedrate: mapValueToUnits(this.config.get('probeFeedrate'), units),
          touchPlateHeight: mapValueToUnits(this.config.get('touchPlateHeight'), units),
          retractionDistance: mapValueToUnits(this.config.get('retractionDistance'), units)
        });
      }
    };

    unitsDidChange = false;

    componentDidMount() {
      this.addControllerEvents();
    }

    componentWillUnmount() {
      this.isUnmounted = true;
      this.removeControllerEvents();
    }

    componentDidUpdate(prevProps, prevState) {
      const {
        minimized
      } = this.state;

      this.config.set('minimized', minimized);

      // Do not save config settings if the units did change between in and mm
      if (this.unitsDidChange) {
        this.unitsDidChange = false;
        return;
      }

      const { units, mode, probeCommand, isDirectionReversed, useTLO } = this.state;
      this.config.set('mode', mode);
      this.config.set('probeCommand', probeCommand);
      this.config.set('isDirectionReversed', isDirectionReversed);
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

    /**
     * @brief Replaces saved negative values by the direction switch. Before the switch, a negative depth,
     *   plate thickness and retraction distance were the way to probe in the positive direction. The
     *   G-code stays the same.
     */
    migrateNegativeProbeDepth() {
      if (!(Number(this.config.get('probeDepth')) < 0)) {
        return;
      }

      ['probeDepth', 'touchPlateHeight', 'retractionDistance'].forEach(key => {
        this.config.set(key, 0 - (Number(this.config.get(key)) || 0));
      });
      this.config.set('isDirectionReversed', !this.config.get('isDirectionReversed', false));
    }

    getInitialState() {
      this.migrateNegativeProbeDepth();

      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        port: controller.port,
        units: METRIC_UNITS,
        controller: {
          type: controller.type,
          state: controller.state
        },
        workflow: {
          state: controller.workflow.state
        },
        modal: {
          name: MODAL_NONE,
          params: {}
        },
        mode: this.config.get('mode', PROBE_MODE_MANUAL),
        // The state of the current or last run (see the server's controllers/utils/probe-sequence.js)
        run: {
          status: PROBE_STATUS_IDLE
        },
        // The request the dialog shows; null while it is closed
        dialogRequest: null,
        isDirectionReversed: this.config.get('isDirectionReversed', false),
        probeAxis: this.config.get('probeAxis', 'Z'),
        probeCommand: this.config.get('probeCommand', 'G38.2'),
        useTLO: this.config.get('useTLO'),
        probeDepth: Number(this.config.get('probeDepth') || 0).toFixed(3) * 1,
        probeFeedrate: Number(this.config.get('probeFeedrate') || 0).toFixed(3) * 1,
        touchPlateHeight: Number(this.config.get('touchPlateHeight') || 0).toFixed(3) * 1,
        retractionDistance: Number(this.config.get('retractionDistance') || 0).toFixed(3) * 1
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

    getWorkCoordinateSystem() {
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;
      const defaultWCS = 'G54';

      if (controllerType === GRBL) {
        return get(controllerState, 'parserstate.modal.wcs') || defaultWCS;
      }

      if (controllerType === MARLIN) {
        return get(controllerState, 'modal.wcs') || defaultWCS;
      }

      if (controllerType === SMOOTHIE) {
        return get(controllerState, 'parserstate.modal.wcs') || defaultWCS;
      }

      if (controllerType === TINYG) {
        return get(controllerState, 'sr.modal.wcs') || defaultWCS;
      }

      return defaultWCS;
    }

    /**
     * @brief Tells whether the controller reports the probe as touching.
     * @return true or false on Grbl; null on controllers that do not report the probe input
     */
    getIsProbeActive() {
      const { type, state } = this.state.controller;
      if (!this.state.port || type !== GRBL) {
        return null;
      }
      return String(get(state, 'status.pinState', '')).includes('P');
    }

    canClick() {
      const { port, workflow, run } = this.state;
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;

      if (!port) {
        return false;
      }
      if (workflow.state !== WORKFLOW_STATE_IDLE) {
        return false;
      }
      if (isBusy(run)) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (controllerType === GRBL) {
        const activeState = get(controllerState, 'status.activeState');
        const states = [
          GRBL_ACTIVE_STATE_IDLE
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

    renderModeButton(mode, label) {
      const isSelected = (this.state.mode === mode);

      return (
        <button
          type="button"
          className={classNames('btn', 'btn-sm', 'btn-default', styles.modeButton, { 'btn-select': isSelected })}
          aria-pressed={isSelected}
          onClick={() => this.actions.changeMode(mode)}
        >
          {label}
        </button>
      );
    }

    renderRun() {
      const { run, dialogRequest } = this.state;
      const { status, message } = run;

      if (dialogRequest) {
        return null; // the dialog shows the run
      }
      if (isBusy(run)) {
        return (
          <div className="alert alert-info" role="status">
            <div>{status === PROBE_STATUS_STOPPING ? i18n._('Waiting for the machine to stop...') : i18n._('Probing...')}</div>
            <div className="btn-toolbar">
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={status === PROBE_STATUS_STOPPING}
                onClick={this.actions.stopProbe}
              >
                {i18n._('Stop')}
              </button>
              {run.request && (
                <button type="button" className="btn btn-sm btn-default" onClick={this.actions.openRunDialog}>
                  {i18n._('Details')}
                </button>
              )}
            </div>
          </div>
        );
      }
      if (status === PROBE_STATUS_SUCCEEDED || status === PROBE_STATUS_IDLE) {
        return null;
      }
      // This run was not shown in the dialog, e.g. because another client has started it
      return (
        <div className="alert alert-danger alert-dismissible" role="alert">
          <button
            type="button" className="close" aria-label={i18n._('Dismiss')}
            onClick={this.actions.dismissRun}
          >
            <span aria-hidden="true">&times;</span>
          </button>
          {message}
        </div>
      );
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen, mode, units, run, dialogRequest } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const state = {
        ...this.state,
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
            {dialogRequest && (
              <ProbeDialog
                request={dialogRequest}
                run={run}
                units={units}
                canRun={state.canClick}
                onRun={() => actions.runProbeRequest(dialogRequest)}
                onStop={actions.stopProbe}
                onClose={actions.closeProbeDialog}
              />
            )}
            <div className={classNames('btn-group', styles.mode)}>
              {this.renderModeButton(PROBE_MODE_MANUAL, i18n._('Manual'))}
              {this.renderModeButton(PROBE_MODE_WIZARD, i18n._('Wizard'))}
            </div>
            {this.renderRun()}
            {mode === PROBE_MODE_WIZARD ? (
              <Wizard
                config={this.config}
                units={units}
                canClick={state.canClick}
                isProbeActive={this.getIsProbeActive()}
                isRunning={isBusy(run)}
                wcs={this.getWorkCoordinateSystem()}
                canSelectWCS={this.state.controller.type === GRBL}
                onSelect={actions.openProbeDialog}
              />
            ) : (
              <Probe
                state={state}
                actions={actions}
              />
            )}
          </Widget.Content>
        </Widget>
      );
    }
}

export default ProbeWidget;
