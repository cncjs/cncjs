import includes from 'lodash/includes';
import isNumber from 'lodash/isNumber';
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import ensurePositiveNumber from 'app/lib/ensure-positive-number';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import mapMachineToProps from './mapMachineToProps';
import connectWidgetRef from './connectWidgetRef';
import WidgetConfig from '../WidgetConfig';
import Laser from './Laser';
import {
  // Grbl
  GRBL,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  // TinyG
  TINYG
} from '../../constants';
import styles from './index.styl';

class LaserWidgetView extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired,
      innerRef: PropTypes.func,
      // from the machine store
      machineIsOpen: PropTypes.bool,
      port: PropTypes.string,
      controllerType: PropTypes.string,
      controllerState: PropTypes.any,
      controllerSettings: PropTypes.any,
      grblSpindleOverride: PropTypes.number,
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
      toggleLaserTest: () => {
        const expanded = this.state.panel.laserTest.expanded;

        this.setState({
          panel: {
            ...this.state.panel,
            laserTest: {
              ...this.state.panel.laserTest,
              expanded: !expanded
            }
          }
        });
      },
      changeLaserTestPower: (value) => {
        const power = Number(value) || 0;
        this.setState({
          test: {
            ...this.state.test,
            power
          }
        });
      },
      changeLaserTestDuration: (event) => {
        const value = event.target.value;
        if (typeof value === 'string' && value.trim() === '') {
          this.setState({
            test: {
              ...this.state.test,
              duration: ''
            }
          });
        } else {
          this.setState({
            test: {
              ...this.state.test,
              duration: ensurePositiveNumber(value)
            }
          });
        }
      },
      changeLaserTestMaxS: (event) => {
        const value = event.target.value;
        if (typeof value === 'string' && value.trim() === '') {
          this.setState({
            test: {
              ...this.state.test,
              maxS: ''
            }
          });
        } else {
          this.setState({
            test: {
              ...this.state.test,
              maxS: ensurePositiveNumber(value)
            }
          });
        }
      },
      laserTestOn: () => {
        const { power, duration, maxS } = this.state.test;
        controller.command('lasertest:on', power, duration, maxS);
      },
      laserTestOff: () => {
        controller.command('lasertest:off');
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
        panel,
        test
      } = this.state;

      this.config.set('minimized', minimized);
      this.config.set('panel.laserTest.expanded', panel.laserTest.expanded);
      if (isNumber(test.power)) {
        this.config.set('test.power', test.power);
      }
      if (isNumber(test.duration)) {
        this.config.set('test.duration', test.duration);
      }
      if (isNumber(test.maxS)) {
        this.config.set('test.maxS', test.maxS);
      }
    }

    getInitialState() {
      return {
        minimized: this.config.get('minimized', false),
        isFullscreen: false,
        canClick: true, // Defaults to true
        panel: {
          laserTest: {
            expanded: this.config.get('panel.laserTest.expanded')
          }
        },
        test: {
          power: this.config.get('test.power', 0),
          duration: this.config.get('test.duration', 0),
          maxS: this.config.get('test.maxS', 1000)
        }
      };
    }

    canClick() {
      const { test } = this.state;
      const { port, controllerType } = this.props;

      if (!port) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (!(isNumber(test.power) && isNumber(test.duration) && isNumber(test.maxS))) {
        return false;
      }

      return true;
    }

    render() {
      const { widgetId } = this.props;
      const { minimized, isFullscreen } = this.state;
      const isForkedWidget = widgetId.match(/\w+:[\w\-]+/);
      const { controllerType, controllerState, controllerSettings, grblSpindleOverride } = this.props;
      const state = {
        ...this.state,
        controller: {
          type: controllerType,
          state: controllerState,
          settings: controllerSettings,
          grblSpindleOverride
        },
        canClick: this.canClick()
      };
      const actions = {
        ...this.actions
      };

      return (
        <Widget aria-label="Laser widget" fullscreen={isFullscreen}>
          <Widget.Header>
            <Widget.Title>
              <Widget.Sortable className={this.props.sortable.handleClassName}>
                <i aria-hidden="true" className="fa fa-bars" />
                <Space width="8" />
              </Widget.Sortable>
              {isForkedWidget &&
                <i aria-hidden="true" className="fa fa-code-fork" style={{ marginRight: 5 }} />}
              {i18n._('Laser')}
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
              styles.widgetContent,
              { [styles.hidden]: minimized }
            )}
          >
            <Laser
              state={state}
              actions={actions}
            />
          </Widget.Content>
        </Widget>
      );
    }
}

const ConnectedLaserWidget = connectMachine(mapMachineToProps)(LaserWidgetView);

export default connectWidgetRef(ConnectedLaserWidget);

// Exported for unit tests
export { LaserWidgetView };
