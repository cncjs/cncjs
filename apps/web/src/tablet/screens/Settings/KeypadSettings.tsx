import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_KEYPAD_CONFIG, keyLabel, type KeypadDevice,
} from '@cncjs-next/shared/keypad';
import api from 'app/api';
import i18n from 'app/lib/i18n';
import {
  ACTION_ROWS, actionLabel, assignKey, clearAction, extraActions, formatSteps, keysForAction,
  keypadStore, parseFeedrate, parseSteps, refusalLabel, useKeypad,
} from 'app/lib/keypad';
import classNames from '../../lib/cx';
import {
  Card, ConfirmDialog, Icon, InlineMessage, SegmentedControl, TouchButton, showToast,
} from '../../ui';
import { Row, Switch } from './Preferences';
import type { Orientation } from '../types';
import styles from './Keypad.styl';

interface MacroRecord {
  id: string;
  name: string;
}

const useMacroNames = (): Record<string, string> => {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    api.macros.fetch()
      .then((res: { body: { records?: MacroRecord[] } }) => {
        if (alive) {
          const records = res.body.records || [];
          setNames(Object.fromEntries(records.map((record) => [record.id, record.name])));
        }
      })
      .catch(() => { /* the table then shows macro ids */ });
    return () => {
      alive = false;
    };
  }, []);
  return names;
};

const deviceTitle = (device: KeypadDevice): string => device.name || device.path.split('/').pop() || device.path;

const KeypadSettings = ({ orientation }: { orientation: Orientation }) => {
  const {
    config, status, devices, error,
  } = useKeypad();
  const macroNames = useMacroNames();
  const [learning, setLearning] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [stepsDraft, setStepsDraft] = useState(formatSteps(config.steps));
  const [stepsInvalid, setStepsInvalid] = useState(false);
  const [feedDraft, setFeedDraft] = useState(String(config.feedrate));
  const [feedInvalid, setFeedInvalid] = useState(false);
  const mounted = useRef(true);

  const connected = !!status && status.connected;
  const stepsKey = formatSteps(config.steps);

  useEffect(() => () => {
    mounted.current = false;
    keypadStore.cancelLearn();
  }, []);
  useEffect(() => {
    void keypadStore.refreshDevices();
  }, [connected, config.enabled]);
  useEffect(() => {
    setStepsDraft(stepsKey);
    setStepsInvalid(false);
  }, [stepsKey]);
  useEffect(() => {
    setFeedDraft(String(config.feedrate));
    setFeedInvalid(false);
  }, [config.feedrate]);

  const save = async (patch: Parameters<typeof keypadStore.save>[0]) => {
    if (!(await keypadStore.save(patch))) {
      showToast(i18n._('The keypad settings could not be saved.'), 'danger');
    }
  };

  const commitSteps = () => {
    const parsed = parseSteps(stepsDraft);
    if (!parsed.ok) {
      setStepsInvalid(true);
      return;
    }
    setStepsInvalid(false);
    if (parsed.values.join('|') !== config.steps.join('|')) {
      void save({ steps: parsed.values });
    } else {
      setStepsDraft(stepsKey);
    }
  };

  const commitFeed = () => {
    const value = parseFeedrate(feedDraft);
    if (value === null) {
      setFeedInvalid(true);
      return;
    }
    setFeedInvalid(false);
    if (value !== config.feedrate) {
      void save({ feedrate: value });
    }
  };

  const learn = async (action: string) => {
    setLearning(action);
    try {
      const { name } = await keypadStore.learn();
      await save({ mapping: assignKey(config.mapping, action, name) });
      showToast(i18n._('{{- key}} now runs: {{- action}}', { key: keyLabel(name), action: actionLabel(action, macroNames[action.slice(6)]) }), 'ok');
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'ERR_KEYPAD_LEARN_TIMEOUT') {
        showToast(i18n._('No key was pressed.'), 'info');
      } else if (code !== 'ERR_KEYPAD_LEARN_CANCELLED') {
        showToast(i18n._('The keypad is not connected.'), 'warn');
      }
    } finally {
      if (mounted.current) {
        setLearning(null);
      }
    }
  };

  const resetDefaults = () => {
    setConfirmReset(false);
    void save({
      mode: DEFAULT_KEYPAD_CONFIG.mode,
      steps: [...DEFAULT_KEYPAD_CONFIG.steps],
      feedrate: DEFAULT_KEYPAD_CONFIG.feedrate,
      mapping: { ...DEFAULT_KEYPAD_CONFIG.mapping },
    });
  };

  const rows: string[] = [
    ...ACTION_ROWS,
    ...Object.keys(macroNames).map((id) => `macro:${id}`),
    ...extraActions(config.mapping).filter((action) => !action.startsWith('macro:') || !(action.slice(6) in macroNames)),
  ];

  const statusTone = !config.enabled ? 'info' : connected ? 'ok' : 'warn';
  let statusText = i18n._('The keypad is switched off.');
  if (status && !status.supported) {
    statusText = i18n._('The keypad needs a Linux server (evdev).');
  } else if (config.enabled && connected && status) {
    statusText = i18n._('Connected: {{- name}}', { name: status.deviceName || status.device || '' });
  } else if (config.enabled) {
    statusText = i18n._('Not connected. Plug in the USB dongle.');
  }
  const lastAction = status && status.lastAction && !status.lastAction.ok ? status.lastAction : null;

  return (
    <div
      className={classNames(styles.keypad, orientation === 'landscape' ? styles.landscape : styles.portrait)}
      data-testid="tablet-keypad"
    >
      <div className={styles.column}>
        <Card className={styles.card} data-testid="tablet-keypad-card">
          <h3 className={styles.heading}>{i18n._('Wireless keypad')}</h3>
          <p className={styles.note}>{i18n._('A USB keypad on the computer that runs the server. Its keys work with every screen.')}</p>
          <Row title={i18n._('Use the keypad')} hint={i18n._('Saved on the server.')}>
            <Switch
              label={i18n._('Use the keypad')} value={config.enabled} testId="tablet-keypad-enabled"
              onChange={(enabled) => void save({ enabled })}
            />
          </Row>
          <InlineMessage tone={statusTone} data-testid="tablet-keypad-status">
            <span data-testid="tablet-keypad-status-text" data-connected={connected}>{statusText}</span>
            {config.enabled && !connected && status && status.error && (
              <span className={styles.detail} data-testid="tablet-keypad-error">{status.error}</span>
            )}
          </InlineMessage>
          {status && status.lastKey && (
            <p className={styles.note} data-testid="tablet-keypad-lastkey">
              {i18n._('Last key: {{- key}}', { key: `${keyLabel(status.lastKey.name)} (${status.lastKey.name})` })}
            </p>
          )}
          {lastAction && (
            <p className={styles.warn} data-testid="tablet-keypad-lastrefusal">
              {actionLabel(lastAction.action)}: {refusalLabel(lastAction.code, lastAction.message)}
            </p>
          )}

          <div className={styles.deviceHead}>
            <span className={styles.rowTitle}>{i18n._('Device')}</span>
            <TouchButton
              variant="ghost" icon="refresh" aria-label={i18n._('Refresh the device list')}
              data-testid="tablet-keypad-refresh" onClick={() => void keypadStore.refreshDevices()}
            />
          </div>
          <div className={styles.devices} role="radiogroup" aria-label={i18n._('Device')} data-testid="tablet-keypad-devices">
            <button
              type="button" role="radio" aria-checked={config.device === ''}
              className={classNames(styles.device, { [styles.selected]: config.device === '' })}
              data-testid="tablet-keypad-device-auto"
              onClick={() => config.device !== '' && void save({ device: '' })}
            >
              <span className={styles.deviceName}>{i18n._('Automatic')}</span>
              <span className={styles.devicePath}>{i18n._('The first keyboard interface of a USB keypad')}</span>
            </button>
            {devices.map((device, index) => (
              <button
                key={device.path} type="button" role="radio" aria-checked={config.device === device.path}
                className={classNames(styles.device, { [styles.selected]: config.device === device.path })}
                data-testid={`tablet-keypad-device-${index + 1}`}
                onClick={() => config.device !== device.path && void save({ device: device.path })}
              >
                <span className={styles.deviceName}>
                  {deviceTitle(device)}
                  {device.kind === 'other' && <span className={styles.tag}>{i18n._('not a keyboard')}</span>}
                </span>
                <span className={styles.devicePath}>{device.path}</span>
              </button>
            ))}
            {devices.length === 0 && (
              <p className={styles.note} data-testid="tablet-keypad-no-devices">{i18n._('No input devices found.')}</p>
            )}
          </div>

          <Row title={i18n._('Mode after a restart')} hint={i18n._('A key on the keypad switches it at any time.')}>
            <SegmentedControl<'step' | 'continuous'>
              aria-label={i18n._('Mode after a restart')}
              data-testid="tablet-keypad-mode"
              fill={false}
              value={config.mode}
              onChange={(mode) => void save({ mode })}
              options={[
                { value: 'step', label: i18n._('Step'), testId: 'tablet-keypad-mode-step' },
                { value: 'continuous', label: i18n._('Hold to move'), testId: 'tablet-keypad-mode-continuous' },
              ]}
            />
          </Row>
          <Row title={i18n._('Step sizes')} hint={i18n._('mm, separated by commas. The keypad cycles through them.')}>
            <input
              type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off"
              className={classNames(styles.field, { [styles.invalid]: stepsInvalid })}
              aria-label={i18n._('Step sizes')} aria-invalid={stepsInvalid}
              data-testid="tablet-keypad-steps"
              value={stepsDraft}
              onChange={(event) => setStepsDraft(event.target.value)}
              onBlur={commitSteps}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />
            {stepsInvalid && (
              <p className={styles.error} role="alert" data-testid="tablet-keypad-steps-error">
                {i18n._('Enter 1 to 12 different numbers between 0 and 1000.')}
              </p>
            )}
          </Row>
          <Row title={i18n._('Feed rate')} hint={i18n._('mm/min for steps and hold-to-move')}>
            <input
              type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off"
              className={classNames(styles.field, { [styles.invalid]: feedInvalid })}
              aria-label={i18n._('Feed rate')} aria-invalid={feedInvalid}
              data-testid="tablet-keypad-feed"
              value={feedDraft}
              onChange={(event) => setFeedDraft(event.target.value)}
              onBlur={commitFeed}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            />
            {feedInvalid && (
              <p className={styles.error} role="alert" data-testid="tablet-keypad-feed-error">
                {i18n._('Enter a feed rate between 1 and 20000.')}
              </p>
            )}
          </Row>
          {error && <p className={styles.error} role="alert" data-testid="tablet-keypad-save-error">{error}</p>}
        </Card>
      </div>

      <Card className={styles.card} data-testid="tablet-keypad-mapping-card">
        <div className={styles.mappingHead}>
          <h3 className={styles.heading}>{i18n._('Key assignments')}</h3>
          <TouchButton variant="ghost" data-testid="tablet-keypad-reset" onClick={() => setConfirmReset(true)}>
            {i18n._('Restore standard values')}
          </TouchButton>
        </div>
        <ul className={styles.mapping} data-testid="tablet-keypad-mapping">
          {rows.map((action) => {
            const keys = keysForAction(config.mapping, action);
            const isLearning = learning === action;
            const testSlug = action.replace(/\+/g, 'plus').replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '');
            return (
              <li key={action} className={classNames(styles.mapRow, { [styles.learning]: isLearning })} data-testid={`tablet-keypad-row-${testSlug}`}>
                <span className={styles.action}>{actionLabel(action, macroNames[action.slice(6)])}</span>
                <span className={styles.keys} data-testid={`tablet-keypad-key-${testSlug}`}>
                  {isLearning
                    ? i18n._('Press a key on the keypad')
                    : keys.length > 0
                      ? keys.map((key) => <kbd key={key} className={styles.key} title={key}>{keyLabel(key)}</kbd>)
                      : <span className={styles.none}>{i18n._('Not assigned')}</span>}
                </span>
                {isLearning
                  ? (
                    <TouchButton
                      variant="secondary" data-testid={`tablet-keypad-cancel-${testSlug}`}
                      onClick={() => keypadStore.cancelLearn()}
                    >
                      {i18n._('Cancel')}
                    </TouchButton>
                  )
                  : (
                    <div className={styles.mapButtons}>
                      <TouchButton
                        variant="secondary" data-testid={`tablet-keypad-learn-${testSlug}`}
                        disabled={!connected || learning !== null}
                        onClick={() => void learn(action)}
                      >
                        {i18n._('Learn')}
                      </TouchButton>
                      <TouchButton
                        variant="ghost" aria-label={i18n._('Remove the key of {{- action}}', { action: actionLabel(action, macroNames[action.slice(6)]) })}
                        data-testid={`tablet-keypad-clear-${testSlug}`}
                        disabled={keys.length === 0}
                        onClick={() => void save({ mapping: clearAction(config.mapping, action) })}
                      >
                        <Icon name="close" size={20} />
                      </TouchButton>
                    </div>
                  )}
              </li>
            );
          })}
        </ul>
        {!connected && <p className={styles.note}>{i18n._('Learn needs a connected keypad.')}</p>}
      </Card>

      <ConfirmDialog
        open={confirmReset}
        data-testid="tablet-keypad-reset-confirm"
        title={i18n._('Restore the keypad defaults?')}
        message={i18n._('Key assignments, step sizes, feed rate and mode go back to the standard values. The device and the on/off switch stay.')}
        confirmLabel={i18n._('Restore')}
        tone="danger"
        onCancel={() => setConfirmReset(false)}
        onConfirm={resetDefaults}
      />
    </div>
  );
};

export default KeypadSettings;
