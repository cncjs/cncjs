import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_KEYPAD_CONFIG, keyLabel } from '@cncjs-next/shared/keypad';
import Space from 'app/components/Space';
import i18n from 'app/lib/i18n';
import {
  ACTION_ROWS, actionLabel, assignKey, clearAction, formatSteps, keysForAction, keypadStore,
  parseFeedrate, parseSteps, useKeypad,
} from 'app/lib/keypad';
import styles from './index.styl';

// Desktop place for the wireless keypad (docs/keypad.md): switch, device, steps, feed rate and the key table.
// Every change is saved at once; the server applies it without a restart.
const Keypad = () => {
  const { config, status, devices, error } = useKeypad();
  const [learning, setLearning] = useState(null);
  const [steps, setSteps] = useState(formatSteps(config.steps));
  const [feed, setFeed] = useState(String(config.feedrate));
  const mounted = useRef(true);

  useEffect(() => () => {
    mounted.current = false;
    keypadStore.cancelLearn();
  }, []);
  useEffect(() => {
    keypadStore.refreshDevices();
  }, []);
  useEffect(() => setSteps(formatSteps(config.steps)), [config.steps]);
  useEffect(() => setFeed(String(config.feedrate)), [config.feedrate]);

  const connected = !!status && status.connected;

  const learn = async (action) => {
    setLearning(action);
    try {
      const { name } = await keypadStore.learn();
      await keypadStore.save({ mapping: assignKey(config.mapping, action, name) });
    } catch (err) {
      // timeout or cancelled: nothing to do
    } finally {
      if (mounted.current) {
        setLearning(null);
      }
    }
  };

  const commitSteps = () => {
    const parsed = parseSteps(steps);
    if (parsed.ok) {
      keypadStore.save({ steps: parsed.values });
    } else {
      setSteps(formatSteps(config.steps));
    }
  };

  const commitFeed = () => {
    const value = parseFeedrate(feed);
    if (value === null) {
      setFeed(String(config.feedrate));
    } else {
      keypadStore.save({ feedrate: value });
    }
  };

  let statusText = i18n._('The keypad is switched off.');
  if (status && !status.supported) {
    statusText = i18n._('The keypad needs a Linux server (evdev).');
  } else if (config.enabled && connected) {
    statusText = i18n._('Connected: {{name}}', { name: status.deviceName || status.device || '' });
  } else if (config.enabled) {
    statusText = i18n._('Not connected. Plug in the USB dongle.');
  }

  return (
    <form onSubmit={(event) => event.preventDefault()} style={{ marginTop: -10 }}>
      <div style={{ marginBottom: 24 }}>
        <h5>{i18n._('Wireless keypad')}</h5>
        <div className={styles.formFields}>
          <div className={styles.formGroup}>
            <div className="checkbox">
              <label>
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(event) => keypadStore.save({ enabled: event.target.checked })}
                />
                {i18n._('Use the keypad')}
              </label>
            </div>
          </div>
          <p className={styles.status}>
            <span className={connected ? 'text-success' : 'text-muted'}>
              <i className={connected ? 'fa fa-check-circle' : 'fa fa-circle-o'} />
            </span>
            <Space width="8" />
            {statusText}
            {config.enabled && !connected && status && status.error ? <small className="text-muted"> ({status.error})</small> : null}
          </p>
          <div className={styles.formGroup}>
            <label>{i18n._('Device')}</label>
            <select
              className="form-control"
              value={config.device}
              onChange={(event) => keypadStore.save({ device: event.target.value })}
            >
              <option value="">{i18n._('Automatic')}</option>
              {devices.map((device) => (
                <option key={device.path} value={device.path}>
                  {`${device.name || device.path} (${device.path.split('/').pop()})`}
                </option>
              ))}
              {config.device && !devices.some((device) => device.path === config.device) && (
                <option value={config.device}>{config.device}</option>
              )}
            </select>
          </div>
          <div className={styles.formGroup}>
            <label>{i18n._('Step sizes')} (mm)</label>
            <input
              type="text"
              className="form-control"
              value={steps}
              onChange={(event) => setSteps(event.target.value)}
              onBlur={commitSteps}
            />
          </div>
          <div className={styles.formGroup}>
            <label>{i18n._('Feed rate')} (mm/min)</label>
            <input
              type="text"
              className="form-control shorter"
              value={feed}
              onChange={(event) => setFeed(event.target.value)}
              onBlur={commitFeed}
            />
          </div>
          <div className={styles.formGroup}>
            <label>{i18n._('Mode after a restart')}</label>
            <select
              className="form-control short"
              value={config.mode}
              onChange={(event) => keypadStore.save({ mode: event.target.value })}
            >
              <option value="step">{i18n._('Step')}</option>
              <option value="continuous">{i18n._('Hold to move')}</option>
            </select>
          </div>
        </div>
        {error && <p className="text-danger">{error}</p>}
      </div>

      <div style={{ marginBottom: 24 }}>
        <h5>{i18n._('Key assignments')}</h5>
        <table className={`table table-condensed ${styles.mapping}`}>
          <tbody>
            {ACTION_ROWS.map((action) => {
              const keys = keysForAction(config.mapping, action);
              return (
                <tr key={action}>
                  <td style={{ verticalAlign: 'middle' }}>{actionLabel(action)}</td>
                  <td style={{ verticalAlign: 'middle' }}>
                    {learning === action
                      ? <em>{i18n._('Press a key on the keypad')}</em>
                      : keys.map((key) => <kbd key={key} title={key}>{keyLabel(key)}</kbd>)}
                  </td>
                  <td className="text-right" style={{ verticalAlign: 'middle' }}>
                    {learning === action
                      ? (
                        <button type="button" className="btn btn-default btn-sm" onClick={() => keypadStore.cancelLearn()}>
                          {i18n._('Cancel')}
                        </button>
                      )
                      : (
                        <>
                          <button
                            type="button"
                            className="btn btn-default btn-sm"
                            disabled={!connected || learning !== null}
                            onClick={() => learn(action)}
                          >
                            {i18n._('Learn')}
                          </button>
                          <Space width="4" />
                          <button
                            type="button"
                            className="btn btn-default btn-sm"
                            disabled={keys.length === 0}
                            title={i18n._('Remove the key of {{action}}', { action: actionLabel(action) })}
                            onClick={() => keypadStore.save({ mapping: clearAction(config.mapping, action) })}
                          >
                            <i className="fa fa-times" />
                          </button>
                        </>
                      )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button
          type="button"
          className="btn btn-default"
          onClick={() => keypadStore.save({
            mode: DEFAULT_KEYPAD_CONFIG.mode,
            steps: [...DEFAULT_KEYPAD_CONFIG.steps],
            feedrate: DEFAULT_KEYPAD_CONFIG.feedrate,
            mapping: { ...DEFAULT_KEYPAD_CONFIG.mapping },
          })}
        >
          {i18n._('Restore standard values')}
        </button>
        <p className="text-muted" style={{ marginTop: 10 }}>
          {i18n._('Macros can be assigned in the config file: "macro:<id>". See docs/keypad.md.')}
        </p>
      </div>
    </form>
  );
};

export default Keypad;
