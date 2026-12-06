import classNames from 'classnames';
import { ensureArray } from 'ensure-type';
import get from 'lodash/get';
import includes from 'lodash/includes';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Space from 'app/components/Space';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import styles from './index.styl';

class Spindle extends PureComponent {
    static propTypes = {
      state: PropTypes.object,
      actions: PropTypes.object
    };

    render() {
      const { state, actions } = this.props;
      const { canClick, canToggleSpindleStop, isSpindleStopped, spindleSpeed } = state;
      const spindle = get(state, 'controller.modal.spindle');
      const coolant = ensureArray(get(state, 'controller.modal.coolant'));
      const mistCoolant = coolant.indexOf('M7') >= 0;
      const floodCoolant = coolant.indexOf('M8') >= 0;

      return (
        <div>
          <div className="form-group">
            <div className="row no-gutters">
              <div className="col-xs-6" style={{ paddingRight: 5 }}>
                <label className="control-label">{i18n._('Spindle')}</label>
                <div className="btn-group btn-group-justified" role="group">
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        if (canToggleSpindleStop) {
                          controller.command('spindleStopOverride');
                        } else if (spindleSpeed > 0) {
                          controller.command('gcode', 'M3 S' + spindleSpeed);
                        } else {
                          controller.command('gcode', 'M3');
                        }
                      }}
                      title={canToggleSpindleStop
                        ? i18n._('Restore the spindle stopped during the hold')
                        : i18n._('Spindle On, CW (M3)', { ns: 'gcode' })}
                      disabled={canToggleSpindleStop ? !(isSpindleStopped && spindle === 'M3') : !canClick}
                    >
                      <i
                        className={classNames(
                          'fa',
                          'fa-rotate-right',
                          { 'fa-spin': spindle === 'M3' && !isSpindleStopped }
                        )}
                      />
                      <Space width="4" />
                      M3
                    </button>
                  </div>
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        if (canToggleSpindleStop) {
                          controller.command('spindleStopOverride');
                        } else if (spindleSpeed > 0) {
                          controller.command('gcode', 'M4 S' + spindleSpeed);
                        } else {
                          controller.command('gcode', 'M4');
                        }
                      }}
                      title={canToggleSpindleStop
                        ? i18n._('Restore the spindle stopped during the hold')
                        : i18n._('Spindle On, CCW (M4)', { ns: 'gcode' })}
                      disabled={canToggleSpindleStop ? !(isSpindleStopped && spindle === 'M4') : !canClick}
                    >
                      <i
                        className={classNames(
                          'fa',
                          'fa-rotate-left',
                          { 'fa-spin-reverse': spindle === 'M4' && !isSpindleStopped }
                        )}
                      />
                      <Space width="4" />
                      M4
                    </button>
                  </div>
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        // In Hold, M5 would only be queued and run after resuming (inside the
                        // program, if one is paused). Use the Grbl spindle stop toggle instead,
                        // which acts immediately and is restored automatically on resume.
                        if (canToggleSpindleStop) {
                          controller.command('spindleStopOverride');
                        } else {
                          controller.command('gcode', 'M5');
                        }
                      }}
                      title={canToggleSpindleStop
                        ? i18n._('Stop the spindle during the hold (restored when resuming)')
                        : i18n._('Spindle Off (M5)', { ns: 'gcode' })}
                      disabled={canToggleSpindleStop ? (isSpindleStopped || !includes(['M3', 'M4'], spindle)) : !canClick}
                    >
                      <i className="fa fa-power-off" />
                      <Space width="4" />
                      M5
                    </button>
                  </div>
                </div>
              </div>
              <div className="col-xs-6" style={{ paddingLeft: 5 }}>
                <label className="control-label">{i18n._('Coolant')}</label>
                <div className="btn-group btn-group-justified" role="group">
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        controller.command('gcode', 'M7');
                      }}
                      title={i18n._('Mist Coolant On (M7)', { ns: 'gcode' })}
                      disabled={!canClick}
                    >
                      <i
                        className={classNames(
                          styles.icon,
                          styles.iconFan,
                          { 'fa-spin': mistCoolant }
                        )}
                      />
                      <Space width="4" />
                      M7
                    </button>
                  </div>
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        controller.command('gcode', 'M8');
                      }}
                      title={i18n._('Flood Coolant On (M8)', { ns: 'gcode' })}
                      disabled={!canClick}
                    >
                      <i
                        className={classNames(
                          styles.icon,
                          styles.iconFan,
                          { 'fa-spin': floodCoolant }
                        )}
                      />
                      <Space width="4" />
                      M8
                    </button>
                  </div>
                  <div className="btn-group btn-group-sm" role="group">
                    <button
                      type="button"
                      className="btn btn-default"
                      style={{ padding: '5px 0' }}
                      onClick={() => {
                        controller.command('gcode', 'M9');
                      }}
                      title={i18n._('Coolant Off (M9)', { ns: 'gcode' })}
                      disabled={!canClick}
                    >
                      <i className="fa fa-power-off" />
                      <Space width="4" />
                      M9
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="form-group">
            <div className="row no-gutters">
              <div className="col-xs-6" style={{ paddingRight: 5 }}>
                <label className="control-label">{i18n._('Spindle Speed')}</label>
                <div className="input-group input-group-sm">
                  <input
                    type="number"
                    className="form-control"
                    value={spindleSpeed}
                    placeholder="0"
                    min={0}
                    step={1}
                    onChange={actions.handleSpindleSpeedChange}
                    disabled={!canClick}
                  />
                  <span className="input-group-addon">{i18n._('RPM')}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }
}

export default Spindle;
