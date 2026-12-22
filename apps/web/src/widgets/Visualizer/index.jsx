import chainedFunction from 'chained-function';
import classNames from 'classnames';
import ExpressionEvaluator from 'expr-eval';
import includes from 'lodash/includes';
import get from 'lodash/get';
import pubsub from 'pubsub-js';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Anchor from 'app/components/Anchor';
import { Button } from 'app/components/Buttons';
import ModalTemplate from 'app/components/ModalTemplate';
import Modal from 'app/components/Modal';
import { saveToServer } from 'app/components/ServerFileDialogs';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import { canSimulate } from 'app/lib/gcode-sim/rules';
import connectMachine from 'app/lib/machine/connectMachine';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import portal from 'app/lib/portal';
import * as WebGL from 'app/lib/three/WebGL';
import WidgetConfig from '../WidgetConfig';
import PrimaryToolbar from './PrimaryToolbar';
import SecondaryToolbar from './SecondaryToolbar';
import WorkflowControl from './WorkflowControl';
import Visualizer from './Visualizer';
import SimulationBar from './SimulationBar';
import Dashboard from './Dashboard';
import Notifications from './Notifications';
import Loading from './Loading';
import Rendering from './Rendering';
import WatchDirectory from './WatchDirectory';
import {
  mapMachineToProps,
  getControllerState,
  getReportedUnits,
  getPositions,
  getSenderView
} from './machineView';
import {
  // Units
  METRIC_UNITS,
  // Grbl
  GRBL,
  GRBL_ACTIVE_STATE_RUN,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_RUN,
  // TinyG
  TINYG,
  TINYG_MACHINE_STATE_RUN,
  // Workflow
  WORKFLOW_STATE_RUNNING,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_IDLE
} from '../../constants';
import {
  CAMERA_MODE_PAN,
  CAMERA_MODE_ROTATE,
  MODAL_WATCH_DIRECTORY,
  NOTIFICATION_M6_TOOL_CHANGE
} from './constants';
import styles from './index.styl';

const CAMERA_POSITIONS = ['top', '3d', 'front', 'left', 'right'];
const normalizeCameraPosition = (value) => (CAMERA_POSITIONS.includes(value) ? value : 'top');

const translateExpression = (function() {
  const { Parser } = ExpressionEvaluator;
  const reExpressionContext = new RegExp(/\[[^\]]+\]/g);

  return function (gcode, context = controller.context) {
    if (typeof gcode !== 'string') {
      log.error(`Invalid parameter: gcode=${gcode}`);
      return '';
    }

    const lines = gcode.split('\n');

    // The work position (i.e. posx, posy, posz) are not included in the context
    context = {
      ...controller.context,
      ...context
    };

    return lines.map(line => {
      try {
        line = line.replace(reExpressionContext, (match) => {
          const expr = match.slice(1, -1);
          return Parser.evaluate(expr, context);
        });
      } catch (e) {
        // Bypass unknown expression
      }

      return line;
    }).join('\n');
  };
}());

const displayWebGLErrorMessage = () => {
  portal(({ onClose }) => (
    <Modal disableOverlay size="xs" onClose={onClose}>
      <Modal.Header>
        <Modal.Title>
          WebGL Error Message
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <ModalTemplate type="warning">
          {window.WebGLRenderingContext && (
            <div>
              Your graphics card does not seem to support <Anchor href="http://khronos.org/webgl/wiki/Getting_a_WebGL_Implementation">WebGL</Anchor>.
              <br />
              Find out how to get it <Anchor href="http://get.webgl.org/">here</Anchor>.
            </div>
          )}
          {!window.WebGLRenderingContext && (
            <div>
              Your browser does not seem to support <Anchor href="http://khronos.org/webgl/wiki/Getting_a_WebGL_Implementation">WebGL</Anchor>.
              <br />
              Find out how to get it <Anchor href="http://get.webgl.org/">here</Anchor>.
            </div>
          )}
        </ModalTemplate>
      </Modal.Body>
      <Modal.Footer>
        <Button
          onClick={onClose}
        >
          {i18n._('OK')}
        </Button>
      </Modal.Footer>
    </Modal>
  ));
};

const GCodeName = ({ name, isProbeCompensationApplied, style, ...props }) => {
  if (!name) {
    return null;
  }

  return (
    <div style={{ position: 'absolute', bottom: 8, left: 8, pointerEvents: 'none' }}>
      {isProbeCompensationApplied && (
        <div
          style={{
            display: 'inline-block',
            marginBottom: 4,
            fontSize: '1.2rem',
            color: '#d9534f',
            fontWeight: 'bold',
            backgroundColor: 'var(--color-overlay-bg-strong)',
            padding: '4px 8px',
            borderRadius: '3px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          }}
        >
          {i18n._('Probe compensation applied')}
        </div>
      )}
      <div
        style={{
          fontSize: '1.5rem',
          color: 'var(--color-icon-active)',
          opacity: 0.5,
          ...style,
        }}
        {...props}
      >
        {name}
      </div>
    </div>
  );
};

class VisualizerWidget extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      // From the machine store, see machineView.js
      port: PropTypes.string,
      controllerType: PropTypes.string,
      workflowState: PropTypes.string,
      status: PropTypes.object,
      modal: PropTypes.object,
      raw: PropTypes.any,
      sender: PropTypes.object,
      rapidX: PropTypes.number,
      rapidY: PropTypes.number,
      rapidZ: PropTypes.number
    };

    config = new WidgetConfig(this.props.widgetId);

    state = {
      ...this.getInitialState(),
      units: getReportedUnits(this.props) || METRIC_UNITS,
      heightmapOpacity: this.config.get('probe.heightmapOpacity', 50),
      heightmapVisible: false,
      // G-code simulation (a dry run in the 3D view, never sent to the controller)
      simulating: false
    };

    handleHeightmapVisibilityChange = (heightmapVisible) => {
      if (heightmapVisible !== this.state.heightmapVisible) {
        this.setState({ heightmapVisible });
      }
    };

    actions = {
      startSimulation: () => {
        this.setState({ simulating: true });
      },
      stopSimulation: () => {
        this.setState((state) => (state.simulating ? { simulating: false } : null));
      },
      changeHeightmapOpacity: (heightmapOpacity) => {
        this.setState({ heightmapOpacity });
      },
      dismissNotification: () => {
        this.setState((state) => ({
          notification: {
            ...state.notification,
            type: '',
            data: ''
          }
        }));
      },
      openModal: (name = '', params = {}) => {
        this.setState((state) => ({
          modal: {
            name: name,
            params: params
          }
        }));
      },
      closeModal: () => {
        this.setState((state) => ({
          modal: {
            name: '',
            params: {}
          }
        }));
      },
      updateModalParams: (params = {}) => {
        this.setState((state) => ({
          modal: {
            ...state.modal,
            params: {
              ...state.modal.params,
              ...params
            }
          }
        }));
      },
      // Load file from watch directory
      loadFile: (file) => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            loading: true,
            rendering: false,
            ready: false
          }
        }));

        controller.command('watchdir:load', file, (err, data) => {
          if (err) {
            this.setState((state) => ({
              gcode: {
                ...state.gcode,
                loading: false,
                rendering: false,
                ready: false
              }
            }));

            log.error(err);
            return;
          }

          log.debug(data); // TODO
        });
      },
      // Stores the file in the server's file folder first, then loads it
      uploadFile: (gcode, meta) => {
        const context = {};

        saveToServer(meta.name, gcode).then((name) => {
          if (!name) {
            return; // cancelled, or the error has been shown
          }

          this.setState((state) => ({
            gcode: {
              ...state.gcode,
              loading: true,
              rendering: false,
              ready: false,
              isProbeCompensationApplied: false
            }
          }));

          controller.command('gcode:load', name, gcode, context, (err, data) => {
            if (err) {
              this.setState((state) => ({
                gcode: {
                  ...state.gcode,
                  loading: false,
                  rendering: false,
                  ready: false
                }
              }));

              log.error(err);
              return;
            }

            log.debug(data); // TODO
          });
        });
      },
      loadGCode: (name, gcode, isProbeCompensationApplied = false) => {
        const capable = {
          view3D: !!this.visualizer
        };

        const updater = (state) => ({
          gcode: {
            ...state.gcode,
            loading: false,
            rendering: capable.view3D,
            ready: !capable.view3D,
            content: gcode,
            isProbeCompensationApplied: isProbeCompensationApplied,
            bbox: {
              min: {
                x: 0,
                y: 0,
                z: 0
              },
              max: {
                x: 0,
                y: 0,
                z: 0
              }
            }
          }
        });
        const callback = () => {
          // Clear gcode bounding box
          controller.context = {
            ...controller.context,
            xmin: 0,
            xmax: 0,
            ymin: 0,
            ymax: 0,
            zmin: 0,
            zmax: 0
          };

          if (!capable.view3D) {
            return;
          }

          setTimeout(() => {
            this.visualizer.load(name, gcode, ({ bbox }) => {
              // Set gcode bounding box
              controller.context = {
                ...controller.context,
                xmin: bbox.min.x,
                xmax: bbox.max.x,
                ymin: bbox.min.y,
                ymax: bbox.max.y,
                zmin: bbox.min.z,
                zmax: bbox.max.z
              };

              pubsub.publish('gcode:bbox', bbox);

              this.setState((state) => ({
                gcode: {
                  ...state.gcode,
                  loading: false,
                  rendering: false,
                  ready: true,
                  bbox: bbox
                }
              }));
            });
          }, 0);
        };

        this.setState(updater, callback);
      },
      unloadGCode: () => {
        const visualizer = this.visualizer;
        if (visualizer) {
          visualizer.unload();
        }

        // Clear gcode bounding box
        controller.context = {
          ...controller.context,
          xmin: 0,
          xmax: 0,
          ymin: 0,
          ymax: 0,
          zmin: 0,
          zmax: 0
        };

        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            loading: false,
            rendering: false,
            ready: false,
            content: '',
            isProbeCompensationApplied: false,
            bbox: {
              min: {
                x: 0,
                y: 0,
                z: 0
              },
              max: {
                x: 0,
                y: 0,
                z: 0
              }
            }
          }
        }));
      },
      handleRun: () => {
        const workflowState = this.props.workflowState;
        console.assert(includes([WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED], workflowState));

        if (workflowState === WORKFLOW_STATE_IDLE) {
          controller.command('gcode:start');
          return;
        }

        if (workflowState === WORKFLOW_STATE_PAUSED) {
          const { notification } = this.state;

          // M6 Tool Change
          if (notification.type === NOTIFICATION_M6_TOOL_CHANGE) {
            portal(({ onClose }) => (
              <Modal disableOverlay size="xs" onClose={onClose}>
                <Modal.Header>
                  <Modal.Title>
                    {i18n._('Tool Change')}
                  </Modal.Title>
                </Modal.Header>
                <Modal.Body>
                  {i18n._('Are you sure you want to resume program execution?')}
                </Modal.Body>
                <Modal.Footer>
                  <Button onClick={onClose}>
                    {i18n._('No')}
                  </Button>
                  <Button
                    btnStyle="primary"
                    onClick={chainedFunction(
                      () => {
                        controller.command('gcode:resume');
                      },
                      onClose
                    )}
                  >
                    {i18n._('Yes')}
                  </Button>
                </Modal.Footer>
              </Modal>
            ));

            return;
          }

          controller.command('gcode:resume');
        }
      },
      handlePause: () => {
        console.assert(includes([WORKFLOW_STATE_RUNNING], this.props.workflowState));

        controller.command('gcode:pause');
      },
      handleStop: () => {
        console.assert(includes([WORKFLOW_STATE_PAUSED], this.props.workflowState));

        controller.command('gcode:stop', { force: true });
      },
      handleClose: () => {
        console.assert(includes([WORKFLOW_STATE_IDLE], this.props.workflowState));

        controller.command('gcode:unload');

        pubsub.publish('gcode:unload'); // Unload the G-code
      },
      setBoundingBox: (bbox) => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            bbox: bbox
          }
        }));
      },
      toggle3DView: () => {
        if (!WebGL.isWebGLAvailable() && this.state.disabled) {
          displayWebGLErrorMessage();
          return;
        }

        this.setState((state) => ({
          disabled: !state.disabled
        }));
      },
      toPerspectiveProjection: (projection) => {
        this.setState((state) => ({
          projection: 'perspective'
        }));
      },
      toOrthographicProjection: (projection) => {
        this.setState((state) => ({
          projection: 'orthographic'
        }));
      },
      toggleGCodeFilename: () => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            displayName: !state.gcode.displayName
          }
        }));
      },
      toggleLimitsVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            limits: {
              ...state.objects.limits,
              visible: !state.objects.limits.visible
            }
          }
        }));
      },
      toggleCoordinateSystemVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            coordinateSystem: {
              ...state.objects.coordinateSystem,
              visible: !state.objects.coordinateSystem.visible
            }
          }
        }));
      },
      toggleGridLineNumbersVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            gridLineNumbers: {
              ...state.objects.gridLineNumbers,
              visible: !state.objects.gridLineNumbers.visible
            }
          }
        }));
      },
      toggleCuttingToolVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            cuttingTool: {
              ...state.objects.cuttingTool,
              visible: !state.objects.cuttingTool.visible
            }
          }
        }));
      },
      camera: {
        toRotateMode: () => {
          this.setState((state) => ({
            cameraMode: CAMERA_MODE_ROTATE
          }));
        },
        toPanMode: () => {
          this.setState((state) => ({
            cameraMode: CAMERA_MODE_PAN
          }));
        },
        zoomFit: () => {
          if (this.visualizer) {
            this.visualizer.zoomFit();
          }
        },
        zoomIn: () => {
          if (this.visualizer) {
            this.visualizer.zoomIn();
          }
        },
        zoomOut: () => {
          if (this.visualizer) {
            this.visualizer.zoomOut();
          }
        },
        panUp: () => {
          if (this.visualizer) {
            this.visualizer.panUp();
          }
        },
        panDown: () => {
          if (this.visualizer) {
            this.visualizer.panDown();
          }
        },
        panLeft: () => {
          if (this.visualizer) {
            this.visualizer.panLeft();
          }
        },
        panRight: () => {
          if (this.visualizer) {
            this.visualizer.panRight();
          }
        },
        lookAtCenter: () => {
          if (this.visualizer) {
            this.visualizer.lookAtCenter();
          }
        },
        toTopView: () => {
          this.setState({ cameraPosition: 'top' });
        },
        to3DView: () => {
          this.setState({ cameraPosition: '3d' });
        },
        toFrontView: () => {
          this.setState({ cameraPosition: 'front' });
        },
        toLeftSideView: () => {
          this.setState({ cameraPosition: 'left' });
        },
        toRightSideView: () => {
          this.setState({ cameraPosition: 'right' });
        }
      }
    };

    controllerEvents = {
      'gcode:load': (name, gcode, context) => {
        gcode = translateExpression(gcode, context); // e.g. xmin,xmax,ymin,ymax,zmin,zmax
        // Preserve isProbeCompensationApplied if already set by pubsub (e.g. autolevel compensation)
        const { isProbeCompensationApplied } = this.state.gcode;
        this.actions.loadGCode(name, gcode, isProbeCompensationApplied);
      },
      'gcode:unload': () => {
        this.actions.unloadGCode();
      }
    };

    pubsubTokens = [];

    // refs
    visualizer = null;

    componentDidMount() {
      this.addControllerEvents();

      // Subscribe to gcode:load pubsub events for metadata (e.g., isProbeCompensationApplied flag)
      // Defaults to false so loading a new G-code clears the compensation badge
      this.pubsubTokens.push(
        pubsub.subscribe('gcode:load', (_msg, data) => {
          if (data && typeof data === 'object') {
            this.setState((state) => ({
              gcode: {
                ...state.gcode,
                isProbeCompensationApplied: !!data.isProbeCompensationApplied
              }
            }));
          }
        })
      );

      if (!WebGL.isWebGLAvailable() && !this.state.disabled) {
        displayWebGLErrorMessage();

        setTimeout(() => {
          this.setState((state) => ({
            disabled: true
          }));
        }, 0);
      }
    }

    componentWillUnmount() {
      this.removeControllerEvents();

      // Unsubscribe from pubsub events
      this.pubsubTokens.forEach(token => {
        pubsub.unsubscribe(token);
      });
      this.pubsubTokens = [];
    }

    componentDidUpdate(prevProps, prevState) {
      if (prevProps !== this.props) {
        const nextProps = this.props;
        // The machine store replaces the former serialport:close / controller:state / sender:status listeners.
        if (prevProps.port && !nextProps.port) {
          if (this.visualizer) {
            this.visualizer.hideProbeVisualization();
          }
          this.actions.unloadGCode();
          this.setState(() => ({ ...this.getInitialState() }));
          return;
        }

        const units = getReportedUnits(nextProps);
        if (units && units !== this.state.units) {
          this.setState({ units });
        }

        if (nextProps.sender && nextProps.sender !== prevProps.sender) {
          const { gcode, notification } = getSenderView(nextProps.sender);
          this.setState(state => ({
            gcode: { ...state.gcode, ...gcode },
            notification: { ...state.notification, ...notification }
          }));
        }
      }

      if (this.state.heightmapOpacity !== prevState.heightmapOpacity) {
        this.config.set('probe.heightmapOpacity', this.state.heightmapOpacity);
      }
      if (this.state.disabled !== prevState.disabled) {
        this.config.set('disabled', this.state.disabled);
      }
      if (this.state.projection !== prevState.projection) {
        this.config.set('projection', this.state.projection);
      }
      if (this.state.cameraMode !== prevState.cameraMode) {
        this.config.set('cameraMode', this.state.cameraMode);
      }
      if (this.state.cameraPosition !== prevState.cameraPosition) {
        this.config.set('cameraPosition', this.state.cameraPosition);
      }
      if (this.state.gcode.displayName !== prevState.gcode.displayName) {
        this.config.set('gcode.displayName', this.state.gcode.displayName);
      }
      if (this.state.objects.limits.visible !== prevState.objects.limits.visible) {
        this.config.set('objects.limits.visible', this.state.objects.limits.visible);
      }
      if (this.state.objects.coordinateSystem.visible !== prevState.objects.coordinateSystem.visible) {
        this.config.set('objects.coordinateSystem.visible', this.state.objects.coordinateSystem.visible);
      }
      if (this.state.objects.gridLineNumbers.visible !== prevState.objects.gridLineNumbers.visible) {
        this.config.set('objects.gridLineNumbers.visible', this.state.objects.gridLineNumbers.visible);
      }
      if (this.state.objects.cuttingTool.visible !== prevState.objects.cuttingTool.visible) {
        this.config.set('objects.cuttingTool.visible', this.state.objects.cuttingTool.visible);
      }
    }

    getInitialState() {
      return {
        units: METRIC_UNITS,
        notification: {
          type: '',
          data: ''
        },
        modal: {
          name: '',
          params: {}
        },
        gcode: {
          displayName: this.config.get('gcode.displayName', true),
          loading: false,
          rendering: false,
          ready: false,
          content: '',
          bbox: {
            min: {
              x: 0,
              y: 0,
              z: 0
            },
            max: {
              x: 0,
              y: 0,
              z: 0
            }
          },
          // Updates by the "sender:status" event
          name: '',
          size: 0,
          total: 0,
          sent: 0,
          received: 0,
          isProbeCompensationApplied: false
        },
        disabled: this.config.get('disabled', false),
        projection: this.config.get('projection', 'orthographic'),
        objects: {
          limits: {
            visible: this.config.get('objects.limits.visible', true)
          },
          coordinateSystem: {
            visible: this.config.get('objects.coordinateSystem.visible', true)
          },
          gridLineNumbers: {
            visible: this.config.get('objects.gridLineNumbers.visible', true)
          },
          cuttingTool: {
            visible: this.config.get('objects.cuttingTool.visible', true)
          }
        },
        cameraMode: this.config.get('cameraMode', CAMERA_MODE_PAN),
        cameraPosition: normalizeCameraPosition(this.config.get('cameraPosition', 'top')),
        isAgitated: false // Defaults to false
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

    isAgitated() {
      const { disabled, objects } = this.state;
      const { controllerType, workflowState } = this.props;
      const controllerState = getControllerState(this.props);

      if (workflowState !== WORKFLOW_STATE_RUNNING) {
        return false;
      }
      // Return false when 3D view is disabled
      if (disabled) {
        return false;
      }
      // Return false when the cutting tool is not visible
      if (!objects.cuttingTool.visible) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (controllerType === GRBL) {
        const activeState = get(controllerState, 'status.activeState');
        if (activeState !== GRBL_ACTIVE_STATE_RUN) {
          return false;
        }
      }
      if (controllerType === MARLIN) {
        // Marlin does not have machine state
        return false;
      }
      if (controllerType === SMOOTHIE) {
        const activeState = get(controllerState, 'status.activeState');
        if (activeState !== SMOOTHIE_ACTIVE_STATE_RUN) {
          return false;
        }
      }
      if (controllerType === TINYG) {
        const machineState = get(controllerState, 'sr.machineState');
        if (machineState !== TINYG_MACHINE_STATE_RUN) {
          return false;
        }
      }

      return true;
    }

    render() {
      const { machinePosition, workPosition } = getPositions(this.props, this.state.units);
      const state = {
        ...this.state,
        port: this.props.port,
        controller: {
          type: this.props.controllerType,
          state: getControllerState(this.props)
        },
        workflow: {
          state: this.props.workflowState
        },
        machinePosition,
        workPosition,
        isAgitated: this.isAgitated()
      };
      const actions = {
        ...this.actions
      };
      const showLoader = state.gcode.loading || state.gcode.rendering;
      const capable = {
        view3D: WebGL.isWebGLAvailable() && !state.disabled
      };
      const showDashboard = !capable.view3D && !showLoader;
      const showVisualizer = capable.view3D && !showLoader;
      const showNotifications = !!state.notification.type;
      const activeState = get(state.controller.state, 'status.activeState') || '';
      const simulationAllowed = canSimulate({
        workflowState: state.workflow.state,
        activeState,
        loaded: state.gcode.ready && !!state.gcode.content,
        loading: showLoader
      }) && showVisualizer;
      state.simulation = {
        canStart: simulationAllowed && !state.simulating,
        active: state.simulating
      };

      return (
        <Widget aria-label="3D Visualizer widget" borderless>
          <Widget.Header className={styles.widgetHeader} fixed>
            <PrimaryToolbar
              state={state}
              actions={actions}
            />
          </Widget.Header>
          <Widget.Content
            className={classNames(
              styles.widgetContent,
              { [styles.view3D]: capable.view3D }
            )}
          >
            {state.gcode.loading &&
              <Loading />}
            {state.gcode.rendering &&
              <Rendering />}
            {state.modal.name === MODAL_WATCH_DIRECTORY && (
              <WatchDirectory
                state={state}
                actions={actions}
              />
            )}
            <WorkflowControl
              showHeightmap={showVisualizer && state.heightmapVisible}
              state={state}
              actions={actions}
            />
            <Dashboard
              show={showDashboard}
              state={state}
            />
            {WebGL.isWebGLAvailable() && (
              <Visualizer
                show={showVisualizer}
                onHeightmapVisibilityChange={this.handleHeightmapVisibilityChange}
                cameraPosition={state.cameraPosition}
                ref={node => {
                  this.visualizer = node;
                }}
                state={state}
              />
            )}
            {state.simulating && (
              <SimulationBar
                content={state.gcode.content}
                enabled={simulationAllowed}
                rapidX={this.props.rapidX === undefined ? null : this.props.rapidX}
                rapidY={this.props.rapidY === undefined ? null : this.props.rapidY}
                rapidZ={this.props.rapidZ === undefined ? null : this.props.rapidZ}
                getTarget={() => this.visualizer}
                onExit={actions.stopSimulation}
              />
            )}
            {(showVisualizer && state.gcode.displayName && !state.simulating) && (
              <GCodeName
                name={state.gcode.name}
                isProbeCompensationApplied={state.gcode.isProbeCompensationApplied}
              />
            )}
            {showNotifications && (
              <Notifications
                show={showNotifications}
                type={state.notification.type}
                data={state.notification.data}
                onDismiss={actions.dismissNotification}
              />
            )}
          </Widget.Content>
          {showVisualizer && (
            <Widget.Footer className={styles.widgetFooter}>
              <SecondaryToolbar
                is3DView={capable.view3D}
                cameraMode={state.cameraMode}
                cameraPosition={state.cameraPosition}
                camera={actions.camera}
              />
            </Widget.Footer>
          )}
        </Widget>
      );
    }
}

export default connectMachine(mapMachineToProps)(VisualizerWidget);

// Exported for unit tests
export { VisualizerWidget };
