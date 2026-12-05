import cx from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import WidgetConfig from '../WidgetConfig';
import Custom from './Custom';
import Settings from './Settings';
import {
  MODAL_NONE,
  MODAL_SETTINGS
} from './constants';
import styles from './index.styl';

class CustomWidget extends PureComponent {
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

    /**
     * @brief Expands the widget. Used by Expand All.
     *
     * This only changes the layout, also when the widget's "link enable with expand" setting is on:
     * a disabled widget opens and shows that it is disabled, but a workspace-wide action never enables it.
     */
    expand = () => {
      this.setState({ minimized: false });
    };

    config = new WidgetConfig(this.props.widgetId);

    state = this.getInitialState();

    action = {
      /**
       * @brief Switches the widget on or off.
       *
       * With the "link enable with expand" setting on, disabling also collapses the widget and leaves
       * full screen, since there is nothing left to show. Enabling only switches the widget on, so an
       * enabled widget can keep running while collapsed.
       */
      toggleDisabled: () => {
        const { disabled, linkEnableWithExpand } = this.state;
        if (linkEnableWithExpand && !disabled) {
          this.setState({
            disabled: true,
            minimized: true,
            isFullscreen: false
          });
          return;
        }
        this.setState({ disabled: !disabled });
      },
      /**
       * @brief Enters or leaves full screen. Entering full screen also expands the widget.
       *
       * With the "link enable with expand" setting on, entering full screen also enables a disabled
       * widget that has a URL, so there is something to show.
       */
      toggleFullscreen: () => {
        const { minimized, isFullscreen, linkEnableWithExpand, url } = this.state;
        const nextState = {
          minimized: isFullscreen ? minimized : false,
          isFullscreen: !isFullscreen
        };
        if (linkEnableWithExpand && !isFullscreen && url) {
          nextState.disabled = false;
        }
        this.setState(nextState);
      },
      /**
       * @brief Collapses or expands the widget from its own chevron button.
       *
       * With the "link enable with expand" setting on, expanding also enables a disabled widget that has
       * a URL. Collapsing never disables the widget.
       */
      toggleMinimized: () => {
        const { minimized, linkEnableWithExpand, url } = this.state;
        const nextState = { minimized: !minimized };
        if (linkEnableWithExpand && minimized && url) {
          nextState.disabled = false;
        }
        this.setState(nextState);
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
      refreshContent: () => {
        if (this.content) {
          const forceGet = true;
          this.content.reload(forceGet);
        }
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
      'workflow:state': (workflowState) => {
        this.setState(state => ({
          workflow: {
            state: workflowState
          }
        }));
      }
    };

    content = null;

    component = null;

    componentDidMount() {
      this.addControllerEvents();
    }

    componentWillUnmount() {
      this.removeControllerEvents();
    }

    componentDidUpdate(prevProps, prevState) {
      const {
        disabled,
        minimized,
        title,
        url
      } = this.state;

      this.config.set('disabled', disabled);
      this.config.set('minimized', minimized);
      this.config.set('title', title);
      this.config.set('url', url);
    }

    getInitialState() {
      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        disabled: this.config.get('disabled'),
        linkEnableWithExpand: !!this.config.get('linkEnableWithExpand', false),
        title: this.config.get('title', ''),
        url: this.config.get('url', ''),
        port: controller.port,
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

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen, disabled, title } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const config = this.config;
      const state = {
        ...this.state
      };
      const action = {
        ...this.action
      };
      const buttonWidth = 30;
      const buttonCount = 5; // [Disabled] [Refresh] [Edit] [Toggle] [More]

      return (
        <Widget aria-label="Custom widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title
              style={{ width: `calc(100% - ${buttonWidth * buttonCount}px)` }}
              title={title}
            >
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {title}
            </Widget.Title>
            <Widget.Controls className={this.props.sortable.filterClassName}>
              <Widget.Button
                aria-label={disabled ? 'Enable widget' : 'Disable widget'}
                disabled={!state.url}
                title={disabled ? i18n._('Enable') : i18n._('Disable')}
                type="default"
                onClick={action.toggleDisabled}
              >
                <i
                  aria-hidden="true"
                  className={cx('fa', {
                    'fa-toggle-on': !disabled,
                    'fa-toggle-off': disabled
                  })}
                />
              </Widget.Button>
              <Widget.Button
                aria-label="Refresh content"
                disabled={disabled}
                title={i18n._('Refresh')}
                onClick={action.refreshContent}
              >
                <i aria-hidden="true" className="fa fa-refresh" />
              </Widget.Button>
              <Widget.Button
                aria-label="Edit widget settings"
                title={i18n._('Edit')}
                onClick={() => {
                  action.openModal(MODAL_SETTINGS);
                }}
              >
                <i aria-hidden="true" className="fa fa-cog" />
              </Widget.Button>
              <Widget.Button
                aria-label={minimized ? 'Expand' : 'Collapse'}
                aria-expanded={!minimized}
                disabled={isFullscreen}
                title={minimized ? i18n._('Expand') : i18n._('Collapse')}
                onClick={action.toggleMinimized}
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
                    action.toggleFullscreen();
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
            className={cx(styles.widgetContent, {
              [styles.hidden]: minimized,
              [styles.fullscreen]: isFullscreen
            })}
          >
            {state.modal.name === MODAL_SETTINGS && (
              <Settings
                config={config}
                onSave={() => {
                  const title = config.get('title');
                  const url = config.get('url');
                  const linkEnableWithExpand = !!config.get('linkEnableWithExpand', false);
                  this.setState({
                    linkEnableWithExpand: linkEnableWithExpand,
                    title: title,
                    url: url
                  });
                  action.closeModal();
                }}
                onCancel={action.closeModal}
              />
            )}
            <Custom
              ref={node => {
                this.content = node;
              }}
              config={config}
              disabled={state.disabled}
              fullscreen={isFullscreen}
              url={state.url}
              port={state.port}
            />
          </Widget.Content>
        </Widget>
      );
    }
}

export default CustomWidget;
