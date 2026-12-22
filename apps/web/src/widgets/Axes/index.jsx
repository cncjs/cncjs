/* eslint max-classes-per-file: off */
// The view class and the thin ref-forwarding wrapper (see bottom) live together on purpose.
import cx from 'classnames';
import { ensureArray } from 'ensure-type';
import map from 'lodash/map';
import mapValues from 'lodash/mapValues';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import api from 'app/api';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import combokeys from 'app/lib/combokeys';
import controller from 'app/lib/controller';
import { preventDefault } from 'app/lib/dom-events';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { mapPositionToUnits } from 'app/lib/units';
import { limit } from 'app/lib/normalize-range';
import WidgetConfig from 'app/widgets/WidgetConfig';
import Axes from './Axes';
import KeypadOverlay from './KeypadOverlay';
import Settings from './Settings';
import ShuttleControl from './ShuttleControl';
import {
  // Units
  IMPERIAL_UNITS,
  IMPERIAL_STEPS,
  METRIC_UNITS,
  METRIC_STEPS,
  // Controllers
  MARLIN,
  // Workflow
  WORKFLOW_STATE_RUNNING
} from '../../constants';
import {
  MODAL_NONE,
  MODAL_SETTINGS,
  DEFAULT_AXES
} from './constants';
import { canClick, mapMachineToAxesProps, resolvePositions } from './machineView';
import styles from './index.styl';

class AxesWidgetView extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      onFork: PropTypes.func.isRequired,
      onRemove: PropTypes.func.isRequired,
      sortable: PropTypes.object,
      innerRef: PropTypes.func,

      // From the machine store (see machineView.js)
      port: PropTypes.string,
      controllerType: PropTypes.string,
      workflowState: PropTypes.string,
      machinePosition: PropTypes.object,
      workPosition: PropTypes.object,
      reportedUnits: PropTypes.string,
      wcs: PropTypes.string,
      activeState: PropTypes.string,
      machineState: PropTypes.number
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
      getJogDistance: () => {
        const { units } = this.state;

        if (units === IMPERIAL_UNITS) {
          const step = this.config.get('jog.imperial.step');
          const imperialJogDistances = ensureArray(this.config.get('jog.imperial.distances', []));
          const imperialJogSteps = [
            ...imperialJogDistances,
            ...IMPERIAL_STEPS
          ];
          const distance = Number(imperialJogSteps[step]) || 0;
          return distance;
        }

        if (units === METRIC_UNITS) {
          const step = this.config.get('jog.metric.step');
          const metricJogDistances = ensureArray(this.config.get('jog.metric.distances', []));
          const metricJogSteps = [
            ...metricJogDistances,
            ...METRIC_STEPS
          ];
          const distance = Number(metricJogSteps[step]) || 0;
          return distance;
        }

        return 0;
      },
      getWorkCoordinateSystem: () => {
        return this.props.wcs;
      },
      setWorkOffsets: (axis, value) => {
        const controllerType = this.props.controllerType;
        axis = (axis || '').toUpperCase();
        value = Number(value) || 0;

        // Marlin
        if (controllerType === MARLIN) {
          // https://marlinfw.org/docs/gcode/G092.html
          // G92 sets a position offset relative to the current position
          const gcode = `G92 ${axis}${value}`;
          controller.command('gcode', gcode);
          return;
        }

        // Grbl, Smoothie, TinyG 0.97-Edge, g2core
        { // G10 L20 sets the work coordinate offset for the active WCS
          const wcs = this.actions.getWorkCoordinateSystem();
          const p = {
            'G54': 1,
            'G55': 2,
            'G56': 3,
            'G57': 4,
            'G58': 5,
            'G59': 6
          }[wcs] || 0;

          const gcode = `G10 L20 P${p} ${axis}${value}`;
          controller.command('gcode', gcode);
        }
      },
      jog: (params = {}) => {
        const s = map(params, (value, letter) => ('' + letter.toUpperCase() + value)).join(' ');
        controller.command('gcode', 'G91'); // relative
        controller.command('gcode', 'G0 ' + s);
        controller.command('gcode', 'G90'); // absolute
      },
      move: (params = {}) => {
        const s = map(params, (value, letter) => ('' + letter.toUpperCase() + value)).join(' ');
        controller.command('gcode', 'G0 ' + s);
      },
      toggleMDIMode: () => {
        this.setState(state => ({
          mdi: {
            ...state.mdi,
            disabled: !state.mdi.disabled
          }
        }));
      },
      toggleKeypadJogging: () => {
        this.setState(state => ({
          jog: {
            ...state.jog,
            keypad: !state.jog.keypad
          }
        }));
      },
      selectAxis: (axis = '') => {
        this.setState(state => ({
          jog: {
            ...state.jog,
            axis: axis
          }
        }));
      },
      selectStep: (value = '') => {
        const step = Number(value);
        this.setState(state => ({
          jog: {
            ...state.jog,
            imperial: {
              ...state.jog.imperial,
              step: (state.units === IMPERIAL_UNITS) ? step : state.jog.imperial.step,
            },
            metric: {
              ...state.jog.metric,
              step: (state.units === METRIC_UNITS) ? step : state.jog.metric.step
            }
          }
        }));
      },
      stepForward: () => {
        this.setState(state => {
          const imperialJogSteps = [
            ...state.jog.imperial.distances,
            ...IMPERIAL_STEPS
          ];
          const metricJogSteps = [
            ...state.jog.metric.distances,
            ...METRIC_STEPS
          ];

          return {
            jog: {
              ...state.jog,
              imperial: {
                ...state.jog.imperial,
                step: (state.units === IMPERIAL_UNITS)
                  ? limit(state.jog.imperial.step + 1, 0, imperialJogSteps.length - 1)
                  : state.jog.imperial.step
              },
              metric: {
                ...state.jog.metric,
                step: (state.units === METRIC_UNITS)
                  ? limit(state.jog.metric.step + 1, 0, metricJogSteps.length - 1)
                  : state.jog.metric.step
              }
            }
          };
        });
      },
      stepBackward: () => {
        this.setState(state => {
          const imperialJogSteps = [
            ...state.jog.imperial.distances,
            ...IMPERIAL_STEPS
          ];
          const metricJogSteps = [
            ...state.jog.metric.distances,
            ...METRIC_STEPS
          ];

          return {
            jog: {
              ...state.jog,
              imperial: {
                ...state.jog.imperial,
                step: (state.units === IMPERIAL_UNITS)
                  ? limit(state.jog.imperial.step - 1, 0, imperialJogSteps.length - 1)
                  : state.jog.imperial.step,
              },
              metric: {
                ...state.jog.metric,
                step: (state.units === METRIC_UNITS)
                  ? limit(state.jog.metric.step - 1, 0, metricJogSteps.length - 1)
                  : state.jog.metric.step
              }
            }
          };
        });
      },
      stepNext: () => {
        this.setState(state => {
          const imperialJogSteps = [
            ...state.jog.imperial.distances,
            ...IMPERIAL_STEPS
          ];
          const metricJogSteps = [
            ...state.jog.metric.distances,
            ...METRIC_STEPS
          ];

          return {
            jog: {
              ...state.jog,
              imperial: {
                ...state.jog.imperial,
                step: (state.units === IMPERIAL_UNITS)
                  ? (state.jog.imperial.step + 1) % imperialJogSteps.length
                  : state.jog.imperial.step,
              },
              metric: {
                ...state.jog.metric,
                step: (state.units === METRIC_UNITS)
                  ? (state.jog.metric.step + 1) % metricJogSteps.length
                  : state.jog.metric.step
              }
            }
          };
        });
      }
    };

    shuttleControlEvents = {
      SELECT_AXIS: (event, { axis }) => {
        const { canClick, jog } = this.state;

        if (!canClick) {
          return;
        }

        if (jog.axis === axis) {
          this.actions.selectAxis(); // deselect axis
        } else {
          this.actions.selectAxis(axis);
        }
      },
      JOG: (event, { axis = null, direction = 1, factor = 1 }) => {
        const { canClick, jog } = this.state;

        if (!canClick) {
          return;
        }

        if (axis !== null && !jog.keypad) {
          // keypad jogging is disabled
          return;
        }

        // The keyboard events of arrow keys for X-axis/Y-axis and pageup/pagedown for Z-axis
        // are not prevented by default. If a jog command will be executed, it needs to
        // stop the default behavior of a keyboard combination in a browser.
        preventDefault(event);

        axis = axis || jog.axis;
        const distance = this.actions.getJogDistance();
        const jogAxis = {
          x: () => this.actions.jog({ X: direction * distance * factor }),
          y: () => this.actions.jog({ Y: direction * distance * factor }),
          z: () => this.actions.jog({ Z: direction * distance * factor }),
          a: () => this.actions.jog({ A: direction * distance * factor }),
          b: () => this.actions.jog({ B: direction * distance * factor }),
          c: () => this.actions.jog({ C: direction * distance * factor })
        }[axis];

        jogAxis && jogAxis();
      },
      JOG_LEVER_SWITCH: (event, { key = '' }) => {
        if (key === '-') {
          this.actions.stepBackward();
        } else if (key === '+') {
          this.actions.stepForward();
        } else {
          this.actions.stepNext();
        }
      },
      SHUTTLE: (event, { zone = 0 }) => {
        const { canClick, jog } = this.state;

        if (!canClick) {
          return;
        }

        if (zone === 0) {
          // Clear accumulated result
          this.shuttleControl.clear();

          if (jog.axis) {
            controller.command('gcode', 'G90');
          }
          return;
        }

        if (!jog.axis) {
          return;
        }

        const distance = Math.min(this.actions.getJogDistance(), 1);
        const feedrateMin = this.config.get('shuttle.feedrateMin');
        const feedrateMax = this.config.get('shuttle.feedrateMax');
        const hertz = this.config.get('shuttle.hertz');
        const overshoot = this.config.get('shuttle.overshoot');

        this.shuttleControl.accumulate(zone, {
          axis: jog.axis,
          distance: distance,
          feedrateMin: feedrateMin,
          feedrateMax: feedrateMax,
          hertz: hertz,
          overshoot: overshoot
        });
      }
    };

    controllerEvents = {
      'config:change': () => {
        this.fetchMDICommands();
      }
    };

    shuttleControl = null;

    fetchMDICommands = async () => {
      try {
        let res;
        res = await api.mdi.fetch();
        const { records: commands } = res.body;
        this.setState(state => ({
          mdi: {
            ...state.mdi,
            commands: commands
          }
        }));
      } catch (err) {
        // Ignore error
      }
    };

    componentDidMount() {
      if (this.props.innerRef) {
        this.props.innerRef(this);
      }
      this.fetchMDICommands();
      this.addControllerEvents();
      this.addShuttleControlEvents();
    }

    componentWillUnmount() {
      if (this.props.innerRef) {
        this.props.innerRef(null);
      }
      this.removeControllerEvents();
      this.removeShuttleControlEvents();
    }

    // Returns true when the state was reset (the follow-up update persists the new state).
    applyPropsChange(prevProps) {
      const props = this.props;

      // Port closed: back to the initial state, but keep the loaded MDI commands
      if (prevProps.port && !props.port) {
        const initialState = this.getInitialState(props);
        this.setState(state => ({
          ...initialState,
          mdi: {
            ...initialState.mdi,
            commands: [...state.mdi.commands]
          }
        }));
        return true;
      }

      // Disable keypad jogging and shuttle wheel when the workflow state is 'running'.
      // This prevents accidental movement while sending G-code commands.
      if (prevProps.workflowState !== props.workflowState) {
        const canJog = (props.workflowState !== WORKFLOW_STATE_RUNNING);
        this.setState(state => ({
          jog: {
            ...state.jog,
            axis: canJog ? state.jog.axis : '',
            keypad: canJog ? state.jog.keypad : false
          }
        }));
      }

      if (
        prevProps.machinePosition !== props.machinePosition ||
        prevProps.workPosition !== props.workPosition ||
        prevProps.reportedUnits !== props.reportedUnits
      ) {
        this.setState(state => {
          const units = props.reportedUnits || state.units;
          const positions = resolvePositions(
            props.controllerType,
            units,
            props.machinePosition,
            props.workPosition
          );
          return {
            units: units,
            machinePosition: {
              ...state.machinePosition,
              ...positions.machinePosition
            },
            workPosition: {
              ...state.workPosition,
              ...positions.workPosition
            }
          };
        });
      }
      return false;
    }

    componentDidUpdate(prevProps, prevState) {
      if (prevProps !== this.props && this.applyPropsChange(prevProps)) {
        return;
      }

      const {
        units,
        minimized,
        axes,
        jog,
        mdi
      } = this.state;

      this.config.set('minimized', minimized);
      this.config.set('axes', axes);
      this.config.set('jog.keypad', jog.keypad);
      if (units === IMPERIAL_UNITS) {
        this.config.set('jog.imperial.step', Number(jog.imperial.step) || 0);
      }
      if (units === METRIC_UNITS) {
        this.config.set('jog.metric.step', Number(jog.metric.step) || 0);
      }
      this.config.set('mdi.disabled', mdi.disabled);
    }

    getInitialState(props = this.props) {
      const units = props.reportedUnits || METRIC_UNITS;
      const positions = resolvePositions(
        props.controllerType,
        units,
        props.machinePosition,
        props.workPosition
      );

      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        units: units,
        modal: {
          name: MODAL_NONE,
          params: {}
        },
        axes: this.config.get('axes', DEFAULT_AXES),
        machinePosition: { // Machine position
          x: '0.000',
          y: '0.000',
          z: '0.000',
          a: '0.000',
          b: '0.000',
          c: '0.000',
          ...positions.machinePosition
        },
        workPosition: { // Work position
          x: '0.000',
          y: '0.000',
          z: '0.000',
          a: '0.000',
          b: '0.000',
          c: '0.000',
          ...positions.workPosition
        },
        jog: {
          axis: '', // Defaults to empty
          keypad: this.config.get('jog.keypad'),
          imperial: {
            step: this.config.get('jog.imperial.step'),
            distances: ensureArray(this.config.get('jog.imperial.distances', []))
          },
          metric: {
            step: this.config.get('jog.metric.step'),
            distances: ensureArray(this.config.get('jog.metric.distances', []))
          }
        },
        mdi: {
          disabled: this.config.get('mdi.disabled'),
          commands: []
        }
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

    addShuttleControlEvents() {
      Object.keys(this.shuttleControlEvents).forEach(eventName => {
        const callback = this.shuttleControlEvents[eventName];
        combokeys.on(eventName, callback);
      });

      // Shuttle Zone
      this.shuttleControl = new ShuttleControl();
      this.shuttleControl.on('flush', ({ axis, feedrate, relativeDistance }) => {
        feedrate = feedrate.toFixed(3) * 1;
        relativeDistance = relativeDistance.toFixed(4) * 1;

        controller.command('gcode', 'G91'); // relative
        controller.command('gcode', 'G1 F' + feedrate + ' ' + axis + relativeDistance);
        controller.command('gcode', 'G90'); // absolute
      });
    }

    removeShuttleControlEvents() {
      Object.keys(this.shuttleControlEvents).forEach(eventName => {
        const callback = this.shuttleControlEvents[eventName];
        combokeys.removeListener(eventName, callback);
      });

      this.shuttleControl.removeAllListeners('flush');
      this.shuttleControl = null;
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const { units, machinePosition, workPosition } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const config = this.config;
      const state = {
        ...this.state,
        // Determine if the motion button is clickable
        canClick: canClick(this.props),
        controller: { type: this.props.controllerType },
        // Output machine position with the display units
        machinePosition: mapValues(machinePosition, (pos, axis) => {
          return String(mapPositionToUnits(pos, units));
        }),
        // Output work position with the display units
        workPosition: mapValues(workPosition, (pos, axis) => {
          return String(mapPositionToUnits(pos, units));
        })
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Axes widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {i18n._('Axes')}
            </Widget.Title>
            <Widget.Controls className={this.props.sortable.filterClassName}>
              <KeypadOverlay
                show={state.canClick && state.jog.keypad}
              >
                <Widget.Button
                  aria-label="Toggle keypad jogging"
                  title={i18n._('Keypad jogging')}
                  onClick={actions.toggleKeypadJogging}
                  inverted={state.jog.keypad}
                  disabled={!state.canClick}
                >
                  <i aria-hidden="true" className="fa fa-keyboard-o" />
                </Widget.Button>
              </KeypadOverlay>
              <Widget.Button
                aria-label="Toggle manual data input mode"
                title={i18n._('Manual Data Input')}
                onClick={actions.toggleMDIMode}
                inverted={!state.mdi.disabled}
              >
                <Space width="4" />
                {i18n._('MDI')}
                <Space width="4" />
              </Widget.Button>
              <Widget.Button
                aria-label="Axes settings"
                title={i18n._('Edit')}
                onClick={(event) => {
                  actions.openModal(MODAL_SETTINGS);
                }}
              >
                <i aria-hidden="true" className="fa fa-cog" />
              </Widget.Button>
              <Widget.Button
                aria-label={minimized ? 'Expand' : 'Collapse'}
                aria-expanded={!minimized}
                disabled={isFullscreen}
                title={minimized ? i18n._('Expand') : i18n._('Collapse')}
                onClick={actions.toggleMinimized}
              >
                <i
                  aria-hidden="true"
                  className={cx(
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
                    className={cx(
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
            className={cx(
              styles['widget-content'],
              { [styles.hidden]: minimized }
            )}
          >
            {state.modal.name === MODAL_SETTINGS && (
              <Settings
                config={config}
                onSave={() => {
                  const axes = config.get('axes', DEFAULT_AXES);
                  const imperialJogDistances = ensureArray(config.get('jog.imperial.distances', []));
                  const metricJogDistances = ensureArray(config.get('jog.metric.distances', []));

                  this.setState(state => ({
                    axes: axes,
                    jog: {
                      ...state.jog,
                      imperial: {
                        ...state.jog.imperial,
                        distances: imperialJogDistances
                      },
                      metric: {
                        ...state.jog.metric,
                        distances: metricJogDistances
                      }
                    }
                  }));

                  actions.closeModal();
                }}
                onCancel={actions.closeModal}
              />
            )}
            <Axes config={config} state={state} actions={actions} />
          </Widget.Content>
        </Widget>
      );
    }
}

// connectMachine does not forward refs, but the workspace calls collapse()/expand() on the widget
// instance. This wrapper stays the ref target and hands the connected view back through `innerRef`.
const ConnectedAxesWidget = connectMachine(mapMachineToAxesProps)(AxesWidgetView);

class AxesWidget extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      onFork: PropTypes.func.isRequired,
      onRemove: PropTypes.func.isRequired,
      sortable: PropTypes.object
    };

    view = null;

    // Public methods
    collapse = () => {
      this.view && this.view.collapse();
    };

    expand = () => {
      this.view && this.view.expand();
    };

    render() {
      return (
        <ConnectedAxesWidget
          {...this.props}
          innerRef={(node) => {
            this.view = node;
          }}
        />
      );
    }
}

export default AxesWidget;

// Exported for unit tests
export { AxesWidgetView };
