import _ from 'lodash';
import classNames from 'classnames';
import pubsub from 'pubsub-js';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import withRouter from 'app/lib/withRouter';
import { Button, ButtonGroup, ButtonToolbar } from 'app/components/Buttons';
import { saveToServer } from 'app/components/ServerFileDialogs';
import DropZone from 'app/components/DropZone';
import api from 'app/api';
import {
  WORKFLOW_STATE_IDLE
} from 'app/constants';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import machine from 'app/lib/machine';
import connectMachine from 'app/lib/machine/connectMachine';
import store from 'app/store';
import MachineStateInspector, { isMachineInspectorEnabled } from 'app/components/MachineStateInspector';
import * as widgetManager from './WidgetManager';
import DefaultWidgets from './DefaultWidgets';
import PrimaryWidgets from './PrimaryWidgets';
import SecondaryWidgets from './SecondaryWidgets';
import ServerConnectionWatcher from './ServerConnectionWatcher';
import FeederPaused from './modals/FeederPaused';
import FeederWait from './modals/FeederWait';
import ServerDisconnectedModal from './modals/ServerDisconnectedModal';
import styles from './index.styl';
import {
  MODAL_NONE,
  MODAL_FEEDER_PAUSED,
  MODAL_FEEDER_WAIT
} from './constants';

const WAIT = '%wait';

const startWaiting = () => {
  // Adds the 'wait' class to <html>
  const root = document.documentElement;
  root.classList.add('wait');
};
const stopWaiting = () => {
  // Adds the 'wait' class to <html>
  const root = document.documentElement;
  root.classList.remove('wait');
};

class Workspace extends PureComponent {
    static propTypes = {
      ...withRouter.propTypes,
      // From the machine-state store (see the connectMachine call below)
      port: PropTypes.string
    };

    state = {
      mounted: false,
      serverConnectionStatus: null,
      modal: {
        name: MODAL_NONE,
        params: {}
      },
      isDraggingFile: false,
      isDraggingWidget: false,
      isUploading: false,
      showPrimaryContainer: store.get('workspace.container.primary.show'),
      showSecondaryContainer: store.get('workspace.container.secondary.show'),
      inactiveCount: _.size(widgetManager.getInactiveWidgets())
    };

    action = {
      openModal: (name = MODAL_NONE, params = {}) => {
        this.setState(state => ({
          modal: {
            name: name,
            params: params
          }
        }));
      },
      closeModal: () => {
        this.setState(state => ({
          modal: {
            name: MODAL_NONE,
            params: {}
          }
        }));
      },
      updateModalParams: (params = {}) => {
        this.setState(state => ({
          modal: {
            ...state.modal,
            params: {
              ...state.modal.params,
              ...params
            }
          }
        }));
      }
    };

    sortableGroup = {
      primary: null,
      secondary: null
    };

    primaryContainer = null;

    secondaryContainer = null;

    primaryToggler = null;

    secondaryToggler = null;

    primaryWidgets = null;

    secondaryWidgets = null;

    defaultContainer = null;

    updateServerConnectionStatus = () => {
      const serverConnectionStatus = controller.connected ? 'connected' : 'disconnected';
      this.setState({ serverConnectionStatus });
    };

    controllerEvents = {
      'connect': this.updateServerConnectionStatus,
      'connect_error': this.updateServerConnectionStatus,
      'disconnect': this.updateServerConnectionStatus
    };

    // Opens or closes the feeder modals for a 'feeder:status' payload from the machine store
    handleFeederStatus = (status) => {
      const { modal } = this.state;
      const { hold, holdReason } = { ...status };

      if (!hold) {
        if (_.includes([MODAL_FEEDER_PAUSED, MODAL_FEEDER_WAIT], modal.name)) {
          this.action.closeModal();
        }
        return;
      }

      const { err, data, msg } = { ...holdReason };

      if (err) {
        this.action.openModal(MODAL_FEEDER_PAUSED, {
          title: i18n._('Error'),
          message: msg,
        });
        return;
      }

      if (data === WAIT) {
        this.action.openModal(MODAL_FEEDER_WAIT, {
          title: '%wait',
          message: msg,
        });
        return;
      }

      const title = {
        'M0': i18n._('M0 Program Pause'),
        'M1': i18n._('M1 Program Pause'),
        'M2': i18n._('M2 Program End'),
        'M30': i18n._('M30 Program End'),
        'M6': i18n._('M6 Tool Change'),
        'M109': i18n._('M109 Set Extruder Temperature'),
        'M190': i18n._('M190 Set Heated Bed Temperature')
      }[data] || data;

      this.action.openModal(MODAL_FEEDER_PAUSED, {
        title: title,
        message: msg,
      });
    };

    widgetEventHandler = {
      onForkWidget: (widgetId) => {
        // TODO
      },
      onRemoveWidget: (widgetId) => {
        const inactiveWidgets = widgetManager.getInactiveWidgets();
        this.setState({ inactiveCount: inactiveWidgets.length });
      },
      onDragStart: () => {
        const { isDraggingWidget } = this.state;
        if (!isDraggingWidget) {
          this.setState({ isDraggingWidget: true });
        }
      },
      onDragEnd: () => {
        const { isDraggingWidget } = this.state;
        if (isDraggingWidget) {
          this.setState({ isDraggingWidget: false });
        }
      }
    };

    togglePrimaryContainer = () => {
      const { showPrimaryContainer } = this.state;
      this.setState({ showPrimaryContainer: !showPrimaryContainer });

      // Publish a 'resize' event
      pubsub.publish('resize'); // Also see "widgets/Visualizer"
    };

    toggleSecondaryContainer = () => {
      const { showSecondaryContainer } = this.state;
      this.setState({ showSecondaryContainer: !showSecondaryContainer });

      // Publish a 'resize' event
      pubsub.publish('resize'); // Also see "widgets/Visualizer"
    };

    resizeDefaultContainer = () => {
      const sidebar = document.querySelector('#sidebar');
      const primaryContainer = this.primaryContainer;
      const secondaryContainer = this.secondaryContainer;
      const primaryToggler = this.primaryToggler;
      const secondaryToggler = this.secondaryToggler;
      const defaultContainer = this.defaultContainer;
      const { showPrimaryContainer, showSecondaryContainer } = this.state;

      { // Mobile-Friendly View
        const { location } = this.props;
        const disableHorizontalScroll = !(showPrimaryContainer && showSecondaryContainer);

        if (location.pathname === '/workspace' && disableHorizontalScroll) {
          // Disable horizontal scroll
          document.body.scrollLeft = 0;
          document.body.style.overflowX = 'hidden';
        } else {
          // Enable horizontal scroll
          document.body.style.overflowX = '';
        }
      }

      if (showPrimaryContainer) {
        defaultContainer.style.left = primaryContainer.offsetWidth + sidebar.offsetWidth + 'px';
      } else {
        defaultContainer.style.left = primaryToggler.offsetWidth + sidebar.offsetWidth + 'px';
      }

      if (showSecondaryContainer) {
        defaultContainer.style.right = secondaryContainer.offsetWidth + 'px';
      } else {
        defaultContainer.style.right = secondaryToggler.offsetWidth + 'px';
      }

      // Publish a 'resize' event
      pubsub.publish('resize'); // Also see "widgets/Visualizer"
    };

    onDrop = (files) => {
      const { port } = this.props;

      if (!port) {
        return;
      }

      let file = files[0];
      let reader = new FileReader();

      reader.onloadend = (event) => {
        const { result, error } = event.target;

        if (error) {
          log.error(error);
          return;
        }

        log.debug('FileReader:', _.pick(file, [
          'lastModified',
          'lastModifiedDate',
          'meta',
          'name',
          'size',
          'type'
        ]));

        // The file goes to the server's file folder first; a duplicate asks the user
        saveToServer(file.name, result).then((name) => {
          if (!name) {
            return Promise.resolve(); // cancelled, or the error has been shown
          }

          startWaiting();
          this.setState({ isUploading: true });

          return api.loadGCode({ port, name, gcode: result })
            .then((res) => {
              const { name = '', gcode = '' } = { ...res.body };
              pubsub.publish('gcode:load', { name, gcode });
            })
            .catch((res) => {
              log.error('Failed to upload G-code file');
            })
            .then(() => {
              stopWaiting();
              this.setState({ isUploading: false });
            });
        });
      };

      try {
        reader.readAsText(file);
      } catch (err) {
        // Ignore error
      }
    };

    updateWidgetsForPrimaryContainer = () => {
      widgetManager.show((activeWidgets, inactiveWidgets) => {
        const widgets = Object.keys(store.get('widgets', {}))
          .filter(widgetId => {
            // e.g. "webcam" or "webcam:d8e6352f-80a9-475f-a4f5-3e9197a48a23"
            const name = widgetId.split(':')[0];
            return _.includes(activeWidgets, name);
          });

        const defaultWidgets = store.get('workspace.container.default.widgets');
        const sortableWidgets = _.difference(widgets, defaultWidgets);
        let primaryWidgets = store.get('workspace.container.primary.widgets');
        let secondaryWidgets = store.get('workspace.container.secondary.widgets');

        primaryWidgets = sortableWidgets.slice();
        _.pullAll(primaryWidgets, secondaryWidgets);
        pubsub.publish('updatePrimaryWidgets', primaryWidgets);

        secondaryWidgets = sortableWidgets.slice();
        _.pullAll(secondaryWidgets, primaryWidgets);
        pubsub.publish('updateSecondaryWidgets', secondaryWidgets);

        // Update inactive count
        this.setState({ inactiveCount: _.size(inactiveWidgets) });
      });
    };

    updateWidgetsForSecondaryContainer = () => {
      widgetManager.show((activeWidgets, inactiveWidgets) => {
        const widgets = Object.keys(store.get('widgets', {}))
          .filter(widgetId => {
            // e.g. "webcam" or "webcam:d8e6352f-80a9-475f-a4f5-3e9197a48a23"
            const name = widgetId.split(':')[0];
            return _.includes(activeWidgets, name);
          });

        const defaultWidgets = store.get('workspace.container.default.widgets');
        const sortableWidgets = _.difference(widgets, defaultWidgets);
        let primaryWidgets = store.get('workspace.container.primary.widgets');
        let secondaryWidgets = store.get('workspace.container.secondary.widgets');

        secondaryWidgets = sortableWidgets.slice();
        _.pullAll(secondaryWidgets, primaryWidgets);
        pubsub.publish('updateSecondaryWidgets', secondaryWidgets);

        primaryWidgets = sortableWidgets.slice();
        _.pullAll(primaryWidgets, secondaryWidgets);
        pubsub.publish('updatePrimaryWidgets', primaryWidgets);

        // Update inactive count
        this.setState({ inactiveCount: _.size(inactiveWidgets) });
      });
    };

    // Subscribed directly (not mapped to props) so feeder updates do not re-render the whole workspace
    feederSelection = machine.select(state => state.feeder);

    isWorkflowIdle = () => machine.getState().workflow.state === WORKFLOW_STATE_IDLE;

    componentDidMount() {
      this.addControllerEvents();
      this.unsubscribeFeeder = this.feederSelection.subscribe(this.handleFeederStatus);
      this.addResizeEventListener();

      setTimeout(() => {
        // A workaround solution to trigger componentDidUpdate on initial render
        this.setState({ mounted: true });
      }, 0);
    }

    componentWillUnmount() {
      this.removeControllerEvents();
      if (this.unsubscribeFeeder) {
        this.unsubscribeFeeder();
        this.unsubscribeFeeder = null;
      }
      this.removeResizeEventListener();
    }

    componentDidUpdate() {
      store.set('workspace.container.primary.show', this.state.showPrimaryContainer);
      store.set('workspace.container.secondary.show', this.state.showSecondaryContainer);

      this.resizeDefaultContainer();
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

    addResizeEventListener() {
      this.onResizeThrottled = _.throttle(this.resizeDefaultContainer, 50);
      window.addEventListener('resize', this.onResizeThrottled);
    }

    removeResizeEventListener() {
      window.removeEventListener('resize', this.onResizeThrottled);
      this.onResizeThrottled = null;
    }

    render() {
      const { style, className, port } = this.props;
      const {
        serverConnectionStatus,
        modal,
        isDraggingFile,
        isDraggingWidget,
        showPrimaryContainer,
        showSecondaryContainer,
        inactiveCount
      } = this.state;
      const hidePrimaryContainer = !showPrimaryContainer;
      const hideSecondaryContainer = !showSecondaryContainer;

      return (
        <div style={style} className={classNames(className, styles.workspace)}>
          {isMachineInspectorEnabled() && <MachineStateInspector />}
          {serverConnectionStatus !== 'disconnected' && modal.name === MODAL_FEEDER_PAUSED && (
            <FeederPaused
              title={modal.params.title}
              message={modal.params.message}
              onClose={this.action.closeModal}
            />
          )}
          {serverConnectionStatus !== 'disconnected' && modal.name === MODAL_FEEDER_WAIT && (
            <FeederWait
              title={modal.params.title}
              message={modal.params.message}
              onClose={this.action.closeModal}
            />
          )}
          {serverConnectionStatus === 'disconnected' && <ServerConnectionWatcher />}
          {serverConnectionStatus === 'disconnected' && <ServerDisconnectedModal />}
          <div
            className={classNames(
              styles.dropzoneOverlay,
              { [styles.hidden]: !(port && isDraggingFile) }
            )}
          >
            <div className={styles.textBlock}>
              {i18n._('Drop G-code file here')}
            </div>
          </div>
          <DropZone
            className={styles.dropzone}
            disabled={!this.isWorkflowIdle()}
            multiple={false}
            onDragEnter={(event) => {
              if (!this.isWorkflowIdle()) {
                return;
              }
              if (isDraggingWidget) {
                return;
              }
              if (!isDraggingFile) {
                this.setState({ isDraggingFile: true });
              }
            }}
            onDragLeave={(event) => {
              if (!this.isWorkflowIdle()) {
                return;
              }
              if (isDraggingWidget) {
                return;
              }
              if (isDraggingFile) {
                this.setState({ isDraggingFile: false });
              }
            }}
            onDrop={(acceptedFiles) => {
              if (!this.isWorkflowIdle()) {
                return;
              }
              if (isDraggingWidget) {
                return;
              }
              if (isDraggingFile) {
                this.setState({ isDraggingFile: false });
              }
              this.onDrop(acceptedFiles);
            }}
          >
            <div className={styles.workspaceTable}>
              <div className={styles.workspaceTableRow}>
                <div
                  ref={node => {
                    this.primaryContainer = node;
                  }}
                  className={classNames(
                    styles.primaryContainer,
                    { [styles.hidden]: hidePrimaryContainer }
                  )}
                >
                  <ButtonToolbar style={{ margin: '5px 0' }}>
                    <ButtonGroup
                      style={{ marginLeft: 0, marginRight: 10 }}
                      btnSize="sm"
                      btnStyle="flat"
                    >
                      <Button
                        aria-label="Hide left panel"
                        style={{ minWidth: 30 }}
                        compact
                        onClick={this.togglePrimaryContainer}
                      >
                        <i aria-hidden="true" className="fa fa-chevron-left" />
                      </Button>
                    </ButtonGroup>
                    <ButtonGroup
                      style={{ marginLeft: 0, marginRight: 10 }}
                      btnSize="sm"
                      btnStyle="flat"
                    >
                      <Button
                        style={{ width: 230 }}
                        onClick={this.updateWidgetsForPrimaryContainer}
                      >
                        <i aria-hidden="true" className="fa fa-list-alt" />
                        {i18n._('Manage Widgets ({{inactiveCount}})', {
                          inactiveCount: inactiveCount
                        })}
                      </Button>
                    </ButtonGroup>
                    <ButtonGroup
                      style={{ marginLeft: 0, marginRight: 0 }}
                      btnSize="sm"
                      btnStyle="flat"
                    >
                      <Button
                        aria-label="Collapse all left panel widgets"
                        style={{ minWidth: 30 }}
                        compact
                        title={i18n._('Collapse All')}
                        onClick={event => {
                          this.primaryWidgets.collapseAll();
                        }}
                      >
                        <i aria-hidden="true" className="fa fa-chevron-up" style={{ fontSize: 14 }} />
                      </Button>
                      <Button
                        aria-label="Expand all left panel widgets"
                        style={{ minWidth: 30 }}
                        compact
                        title={i18n._('Expand All')}
                        onClick={event => {
                          this.primaryWidgets.expandAll();
                        }}
                      >
                        <i aria-hidden="true" className="fa fa-chevron-down" style={{ fontSize: 14 }} />
                      </Button>
                    </ButtonGroup>
                  </ButtonToolbar>
                  <PrimaryWidgets
                    ref={node => {
                      this.primaryWidgets = node;
                    }}
                    onForkWidget={this.widgetEventHandler.onForkWidget}
                    onRemoveWidget={this.widgetEventHandler.onRemoveWidget}
                    onDragStart={this.widgetEventHandler.onDragStart}
                    onDragEnd={this.widgetEventHandler.onDragEnd}
                  />
                </div>
                {hidePrimaryContainer && (
                  <div
                    ref={node => {
                      this.primaryToggler = node;
                    }}
                    className={styles.primaryToggler}
                  >
                    <ButtonGroup
                      btnSize="sm"
                      btnStyle="flat"
                    >
                      <Button
                        aria-label="Show left panel"
                        style={{ minWidth: 30 }}
                        compact
                        onClick={this.togglePrimaryContainer}
                      >
                        <i aria-hidden="true" className="fa fa-chevron-right" />
                      </Button>
                    </ButtonGroup>
                  </div>
                )}
                <div
                  ref={node => {
                    this.defaultContainer = node;
                  }}
                  className={classNames(
                    styles.defaultContainer,
                    styles.fixed
                  )}
                >
                  <DefaultWidgets />
                </div>
                {hideSecondaryContainer && (
                  <div
                    ref={node => {
                      this.secondaryToggler = node;
                    }}
                    className={styles.secondaryToggler}
                  >
                    <ButtonGroup
                      btnSize="sm"
                      btnStyle="flat"
                    >
                      <Button
                        aria-label="Show right panel"
                        style={{ minWidth: 30 }}
                        compact
                        onClick={this.toggleSecondaryContainer}
                      >
                        <i aria-hidden="true" className="fa fa-chevron-left" />
                      </Button>
                    </ButtonGroup>
                  </div>
                )}
                <div
                  ref={node => {
                    this.secondaryContainer = node;
                  }}
                  className={classNames(
                    styles.secondaryContainer,
                    { [styles.hidden]: hideSecondaryContainer }
                  )}
                >
                  <ButtonToolbar style={{ margin: '5px 0' }}>
                    <div className="pull-left">
                      <ButtonGroup
                        style={{ marginLeft: 0, marginRight: 10 }}
                        btnSize="sm"
                        btnStyle="flat"
                      >
                        <Button
                          aria-label="Collapse all right panel widgets"
                          style={{ minWidth: 30 }}
                          compact
                          title={i18n._('Collapse All')}
                          onClick={event => {
                            this.secondaryWidgets.collapseAll();
                          }}
                        >
                          <i aria-hidden="true" className="fa fa-chevron-up" style={{ fontSize: 14 }} />
                        </Button>
                        <Button
                          aria-label="Expand all right panel widgets"
                          style={{ minWidth: 30 }}
                          compact
                          title={i18n._('Expand All')}
                          onClick={event => {
                            this.secondaryWidgets.expandAll();
                          }}
                        >
                          <i aria-hidden="true" className="fa fa-chevron-down" style={{ fontSize: 14 }} />
                        </Button>
                      </ButtonGroup>
                      <ButtonGroup
                        style={{ marginLeft: 0, marginRight: 10 }}
                        btnSize="sm"
                        btnStyle="flat"
                      >
                        <Button
                          style={{ width: 230 }}
                          onClick={this.updateWidgetsForSecondaryContainer}
                        >
                          <i aria-hidden="true" className="fa fa-list-alt" />
                          {i18n._('Manage Widgets ({{inactiveCount}})', {
                            inactiveCount: inactiveCount
                          })}
                        </Button>
                      </ButtonGroup>
                      <ButtonGroup
                        style={{ marginLeft: 0, marginRight: 0 }}
                        btnSize="sm"
                        btnStyle="flat"
                      >
                        <Button
                          aria-label="Hide right panel"
                          style={{ minWidth: 30 }}
                          compact
                          onClick={this.toggleSecondaryContainer}
                        >
                          <i aria-hidden="true" className="fa fa-chevron-right" />
                        </Button>
                      </ButtonGroup>
                    </div>
                  </ButtonToolbar>
                  <SecondaryWidgets
                    ref={node => {
                      this.secondaryWidgets = node;
                    }}
                    onForkWidget={this.widgetEventHandler.onForkWidget}
                    onRemoveWidget={this.widgetEventHandler.onRemoveWidget}
                    onDragStart={this.widgetEventHandler.onDragStart}
                    onDragEnd={this.widgetEventHandler.onDragEnd}
                  />
                </div>
              </div>
            </div>
          </DropZone>
        </div>
      );
    }
}

export default withRouter(connectMachine(state => ({
  port: state.connection.port
}))(Workspace));
