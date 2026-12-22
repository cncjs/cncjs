import debounce from 'lodash/debounce';
import get from 'lodash/get';
import includes from 'lodash/includes';
import classNames from 'classnames';
import { ensureNumber, ensureString } from 'ensure-type';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import api from 'app/api';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import i18n from 'app/lib/i18n';
import ImmutableStore from 'app/lib/immutable-store';
import log from 'app/lib/log';
import { in2mm, mapPositionToUnits, mapValueToUnits } from 'app/lib/units';
import WidgetConfig from '../WidgetConfig';
import Tool from './Tool';
import {
  // Units
  IMPERIAL_UNITS,
  METRIC_UNITS,
  // Grbl
  GRBL,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  // TinyG
  TINYG,
} from '../../constants';
import {
  MODAL_NONE,
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
} from './constants';
import styles from './index.styl';

class ToolWidget extends PureComponent {
  static propTypes = {
    widgetId: PropTypes.string.isRequired,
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

  toolConfig = new ImmutableStore();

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
    setToolChangePolicy: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolChangePolicy: value,
        },
      });
    },
    setToolChangePosition: (pos) => {
      const { x, y, z } = pos;
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolChangeX: x ?? this.state.toolConfig.toolChangeX,
          toolChangeY: y ?? this.state.toolConfig.toolChangeY,
          toolChangeZ: z ?? this.state.toolConfig.toolChangeZ,
        },
      });
    },
    setToolProbePosition: (pos) => {
      const { x, y, z } = pos;
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolProbeX: x ?? this.state.toolConfig.toolProbeX,
          toolProbeY: y ?? this.state.toolConfig.toolProbeY,
          toolProbeZ: z ?? this.state.toolConfig.toolProbeZ,
        },
      });
    },
    setToolProbeCustomCommands: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolProbeCustomCommands: value,
        },
      });
    },
    setToolProbeCommand: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolProbeCommand: value,
        },
      });
    },
    setToolProbeDistance: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolProbeDistance: value,
        },
      });
    },
    setToolProbeFeedrate: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          toolProbeFeedrate: value,
        },
      });
    },
    setTouchPlateHeight: (value) => {
      this.setState({
        toolConfig: {
          ...this.state.toolConfig,
          touchPlateHeight: value,
        },
      });
    },
  };

  loadToolConfig = async () => {
    this.setState({ isFetchingToolConfig: true });

    try {
      const res = await api.getToolConfig();
      const tool = res.body;
      const units = this.state.units;

      // Tool configuration values are stored in the metric system
      this.toolConfig.set('toolChangePolicy', ensureNumber(get(tool, 'toolChangePolicy', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS)));
      this.toolConfig.set('toolChangeX', ensureNumber(get(tool, 'toolChangeX', 0)));
      this.toolConfig.set('toolChangeY', ensureNumber(get(tool, 'toolChangeY', 0)));
      this.toolConfig.set('toolChangeZ', ensureNumber(get(tool, 'toolChangeZ', 0)));
      this.toolConfig.set('toolProbeX', ensureNumber(get(tool, 'toolProbeX', 0)));
      this.toolConfig.set('toolProbeY', ensureNumber(get(tool, 'toolProbeY', 0)));
      this.toolConfig.set('toolProbeZ', ensureNumber(get(tool, 'toolProbeZ', 0)));
      this.toolConfig.set('toolProbeCustomCommands', ensureString(get(tool, 'toolProbeCustomCommands')));
      this.toolConfig.set('toolProbeCommand', ensureString(get(tool, 'toolProbeCommand', 'G38.2')));
      this.toolConfig.set('toolProbeDistance', ensureNumber(get(tool, 'toolProbeDistance', 1)));
      this.toolConfig.set('toolProbeFeedrate', ensureNumber(get(tool, 'toolProbeFeedrate', 10)));
      this.toolConfig.set('touchPlateHeight', ensureNumber(get(tool, 'touchPlateHeight', 0)));

      // The state reflects the values in the current display units
      this.setState({
        toolConfig: {
          toolChangePolicy: this.toolConfig.get('toolChangePolicy'),
          toolChangeX: mapPositionToUnits(this.toolConfig.get('toolChangeX'), units),
          toolChangeY: mapPositionToUnits(this.toolConfig.get('toolChangeY'), units),
          toolChangeZ: mapPositionToUnits(this.toolConfig.get('toolChangeZ'), units),
          toolProbeX: mapPositionToUnits(this.toolConfig.get('toolProbeX'), units),
          toolProbeY: mapPositionToUnits(this.toolConfig.get('toolProbeY'), units),
          toolProbeZ: mapPositionToUnits(this.toolConfig.get('toolProbeZ'), units),
          toolProbeCustomCommands: this.toolConfig.get('toolProbeCustomCommands'),
          toolProbeCommand: this.toolConfig.get('toolProbeCommand'),
          toolProbeDistance: mapValueToUnits(this.toolConfig.get('toolProbeDistance'), units),
          toolProbeFeedrate: mapValueToUnits(this.toolConfig.get('toolProbeFeedrate'), units),
          touchPlateHeight: mapValueToUnits(this.toolConfig.get('touchPlateHeight'), units),
        },
      });

      this.toolConfig.removeAllListeners();

      this.toolConfig.on('change', debounce(async (data) => {
        try {
          await api.setToolConfig(data);
        } catch (err) {
          log.error(err);
        }
      }, 100));
    } catch (err) {
      log.error(err);
    }

    this.setState({ isFetchingToolConfig: false });
  };

  unitsDidChange = false;

  componentDidMount() {
    if (this.props.innerRef) {
      this.props.innerRef(this);
    }
    this.loadToolConfig();
  }

  componentWillUnmount() {
    if (this.props.innerRef) {
      this.props.innerRef(null);
    }
  }

  getToolConfigInUnits(units) {
    return {
      toolChangePolicy: this.toolConfig.get('toolChangePolicy'),
      toolChangeX: mapPositionToUnits(this.toolConfig.get('toolChangeX'), units),
      toolChangeY: mapPositionToUnits(this.toolConfig.get('toolChangeY'), units),
      toolChangeZ: mapPositionToUnits(this.toolConfig.get('toolChangeZ'), units),
      toolProbeCommand: this.toolConfig.get('toolProbeCommand'),
      toolProbeCustomCommands: this.toolConfig.get('toolProbeCustomCommands'),
      toolProbeDistance: mapValueToUnits(this.toolConfig.get('toolProbeDistance'), units),
      toolProbeFeedrate: mapValueToUnits(this.toolConfig.get('toolProbeFeedrate'), units),
      toolProbeX: mapPositionToUnits(this.toolConfig.get('toolProbeX'), units),
      toolProbeY: mapPositionToUnits(this.toolConfig.get('toolProbeY'), units),
      toolProbeZ: mapPositionToUnits(this.toolConfig.get('toolProbeZ'), units),
      touchPlateHeight: mapValueToUnits(this.toolConfig.get('touchPlateHeight'), units),
    };
  }

  componentDidUpdate(prevProps, prevState) {
    const { machineUnits } = this.props;
    if (prevProps !== this.props && machineUnits && machineUnits !== this.state.units) {
      // Set `this.unitsDidChange` to true if the unit has changed
      this.unitsDidChange = true;
      this.setState(state => ({
        units: machineUnits,
        toolConfig: state.toolConfig && this.getToolConfigInUnits(machineUnits),
      }));
      return;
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

    const toolConfig = this.state.toolConfig;
    if (!toolConfig) {
      return;
    }

    const units = this.state.units;
    const toMetric = (value) => ensureNumber((units === IMPERIAL_UNITS) ? in2mm(value) : value);
    const {
      toolChangePolicy,
      toolChangeX,
      toolChangeY,
      toolChangeZ,
      toolProbeCommand,
      toolProbeCustomCommands,
      toolProbeDistance,
      toolProbeFeedrate,
      toolProbeX,
      toolProbeY,
      toolProbeZ,
      touchPlateHeight,
    } = this.state.toolConfig;

    // Tool Config
    this.toolConfig.set('toolChangePolicy', ensureNumber(toolChangePolicy));
    this.toolConfig.set('toolChangeX', toMetric(toolChangeX));
    this.toolConfig.set('toolChangeY', toMetric(toolChangeY));
    this.toolConfig.set('toolChangeZ', toMetric(toolChangeZ));
    this.toolConfig.set('toolProbeX', toMetric(toolProbeX));
    this.toolConfig.set('toolProbeY', toMetric(toolProbeY));
    this.toolConfig.set('toolProbeZ', toMetric(toolProbeZ));
    this.toolConfig.set('toolProbeCustomCommands', ensureString(toolProbeCustomCommands));
    this.toolConfig.set('toolProbeCommand', ensureString(toolProbeCommand));
    this.toolConfig.set('toolProbeDistance', toMetric(toolProbeDistance));
    this.toolConfig.set('toolProbeFeedrate', toMetric(toolProbeFeedrate));
    this.toolConfig.set('touchPlateHeight', toMetric(touchPlateHeight));
  }

  getInitialState() {
    return {
      minimized: this.config.get('minimized', false),
      isFullscreen: false,
      canClick: true, // Defaults to true
      units: this.props.machineUnits || METRIC_UNITS,
      modal: {
        name: MODAL_NONE,
        params: {}
      },
      toolConfig: null,
    };
  }

  canClick() {
    const { port, controllerType } = this.props;

    if (!port) {
      return false;
    }
    if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
      return false;
    }

    return true;
  }

  render() {
    const { minimized, isFullscreen } = this.state;
    const state = {
      ...this.state,
      port: this.props.port,
      isReady: this.props.isReady,
      controller: {
        type: this.props.controllerType,
        state: this.props.controllerState
      },
      machinePosition: this.props.machinePosition,
      canClick: this.canClick()
    };
    const actions = {
      ...this.actions
    };

    return (
      <Widget aria-label="Tool widget" fullscreen={isFullscreen}>
        <Widget.Header>
          <Widget.Title>
            <Widget.Sortable className={this.props.sortable.handleClassName}>
              <i aria-hidden="true" className="fa fa-bars" />
              <Space width="8" />
            </Widget.Sortable>
            {i18n._('Tool')}
          </Widget.Title>
          <Widget.Controls className={this.props.sortable.filterClassName}>
            <Widget.Button
              aria-label="Refresh tool configuration"
              title={i18n._('Refresh')}
              onClick={this.loadToolConfig}
            >
              <i
                aria-hidden="true"
                className={classNames(
                  'fa',
                  'fa-refresh',
                  { 'fa-spin': state.isFetchingToolConfig },
                )}
              />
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
          <Tool
            state={state}
            actions={actions}
          />
        </Widget.Content>
      </Widget>
    );
  }
}

export default ToolWidget;
