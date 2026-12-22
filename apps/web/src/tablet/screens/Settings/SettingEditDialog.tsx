import React, { useEffect, useRef, useState } from 'react';
import i18n from 'app/lib/i18n';
import {
  InlineMessage, SegmentedControl, Sheet, TouchButton, showToast,
} from '../../ui';
import {
  MASK_AXES, axesToMask, buildSetCommand, dangerFor, describeGrblError, editBlock, editKindOf, isUnchanged, maskOf,
  maskToAxes, needsConfirm, validateValue, type EditBlock, type EditGate, type Invalid,
} from './grblEdit';
import { requestSettingsDump, sendAndAwaitAnswer } from './grblEditIo';
import { VALUE_LIMITS, type Lang, type SettingRow } from './grblSettings';
import styles from './SettingEditDialog.styl';

export interface SettingEditDialogProps {
  /** The row as it is in the store right now, so the current value follows a refresh. */
  row: SettingRow;
  lang: Lang;
  gate: EditGate;
  onClose: () => void;
}

export const blockText = (block: EditBlock, activeState: string): string => {
  switch (block) {
    case 'closed':
      return i18n._('Not connected. Use the connection chip in the status bar.');
    case 'controller':
      return i18n._('Settings need a Grbl controller.');
    case 'program':
      return i18n._('A program is running or paused. Settings can be changed when it has finished.');
    default:
      return i18n._('The machine is {{- state}}. Settings can be changed when it is Idle or in Alarm.', { state: activeState || '?' });
  }
};

const invalidText = (reason: Invalid, limit?: number): string => {
  switch (reason) {
    case 'empty':
      return i18n._('Enter a value.');
    case 'negative':
      return i18n._('The value must not be negative.');
    case 'integer':
      return i18n._('Whole numbers only.');
    case 'positive':
      return i18n._('The value must be greater than 0.');
    case 'min':
      return i18n._('The value must be at least {{- limit}}.', { limit });
    case 'max':
      return i18n._('The value must be at most {{- limit}}.', { limit });
    default:
      return i18n._('This is not a Grbl number. Use digits and a dot, for example 250 or 0.05.');
  }
};

const rangeText = (id: number): string | null => {
  const limits = VALUE_LIMITS[id];
  if (!limits) {
    return null;
  }
  if (limits.positive) {
    return i18n._('Allowed: greater than 0');
  }
  if (limits.min !== undefined && limits.max !== undefined) {
    return i18n._('Allowed: {{- min}} to {{- max}}', { min: limits.min, max: limits.max });
  }
  return limits.min !== undefined ? i18n._('Allowed: {{- min}} or more', { min: limits.min }) : null;
};

/** Edit sheet for one Grbl setting: input by type, Save sends `$N=value`, Cancel sends nothing. */
const SettingEditDialog = ({ row, lang, gate, onClose }: SettingEditDialogProps) => {
  const kind = editKindOf(row.def);
  const initial = kind === 'bool' ? (Number(row.value) > 0 ? '1' : '0') : row.value;
  const [text, setText] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => () => {
    alive.current = false;
  }, []);

  const block = editBlock(gate);
  const checked = validateValue(row.id, text);
  const unchanged = isUnchanged(row.value, text);
  const rules = dangerFor(row.id, checked.ok ? checked.number : null);
  const hints = rules.filter((rule) => rule.level === 'hint');
  const warnings = rules.filter((rule) => rule.level === 'confirm');
  const canSave = block === null && checked.ok && !unchanged && !busy;
  const name = row.def ? row.def.name[lang] : i18n._('Unknown setting');

  const change = (next: string) => {
    setText(next);
    setTouched(true);
    setConfirming(false);
    setError(null);
  };

  const save = async () => {
    // Checked again here, not only when rendering (Enter key, state changed meanwhile).
    if (!canSave || !checked.ok) {
      return;
    }
    if (!confirming && needsConfirm(rules)) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await sendAndAwaitAnswer(buildSetCommand(row.id, checked.value));
    if (!alive.current) {
      return;
    }
    if (result.ok) {
      requestSettingsDump();
      showToast(i18n._('Saved {{- key}} = {{- value}}', { key: row.key, value: checked.value }), 'ok');
      onClose();
      return;
    }
    setBusy(false);
    setConfirming(false);
    if ('timeout' in result) {
      setError(i18n._('No answer from the controller. Check the connection and read the settings again.'));
    } else {
      const grbl = describeGrblError(result.line, lang) || result.line;
      setError(i18n._('Grbl refused the value: {{- error}}', { error: grbl }));
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    save();
  };

  const range = kind === 'bool' || kind === 'mask' ? null : rangeText(row.id);
  const axes = maskToAxes(maskOf(text));
  const errorText = touched && !checked.ok ? invalidText(checked.reason, checked.limit) : null;

  return (
    <Sheet
      open
      placement="center"
      title={name}
      hideClose
      onClose={onClose}
      data-testid="tablet-settings-edit"
      footer={(
        <>
          <TouchButton fullWidth data-testid="tablet-settings-edit-cancel" onClick={onClose}>
            {i18n._('Cancel')}
          </TouchButton>
          <TouchButton
            fullWidth
            variant={confirming ? 'danger' : 'primary'}
            disabled={!canSave}
            data-testid="tablet-settings-edit-save"
            onClick={save}
          >
            {busy ? i18n._('Saving') : (confirming ? i18n._('Save anyway') : i18n._('Save'))}
          </TouchButton>
        </>
      )}
    >
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.meta}>
          <span className={styles.key} data-testid="tablet-settings-edit-key">{row.key}</span>
          {row.def && row.def.unit && <span className={styles.unit}>{row.def.unit}</span>}
          <span className={styles.current}>
            {i18n._('Current value')}
            {' '}
            <strong data-testid="tablet-settings-edit-current">{row.value}</strong>
          </span>
        </div>
        {row.def && <p className={styles.desc}>{row.def.description[lang]}</p>}

        {kind === 'bool' && (
          <SegmentedControl<string>
            aria-label={name}
            data-testid="tablet-settings-edit-bool"
            value={text}
            onChange={change}
            options={[
              { value: '1', label: i18n._('On'), testId: 'tablet-settings-edit-bool-on' },
              { value: '0', label: i18n._('Off'), testId: 'tablet-settings-edit-bool-off' },
            ]}
          />
        )}

        {kind === 'mask' && (
          <div className={styles.mask} role="group" aria-label={name}>
            {MASK_AXES.map(({ axis }) => (
              <label key={axis} className={styles.axis}>
                <input
                  type="checkbox"
                  checked={axes[axis]}
                  data-testid={`tablet-settings-edit-axis-${axis.toLowerCase()}`}
                  onChange={(event) => change(String(axesToMask({ ...axes, [axis]: event.target.checked })))}
                />
                <span>{axis}</span>
              </label>
            ))}
            <span className={styles.result}>
              {i18n._('Value')}
              {' '}
              <strong data-testid="tablet-settings-edit-mask-value">{maskOf(text)}</strong>
            </span>
          </div>
        )}

        {kind !== 'bool' && kind !== 'mask' && (
          <>
            <input
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={`${styles.input}${errorText ? ` ${styles.invalid}` : ''}`}
              aria-label={i18n._('New value for {{- key}}', { key: row.key })}
              aria-invalid={errorText !== null}
              data-testid="tablet-settings-edit-input"
              value={text}
              onChange={(event) => change(event.target.value)}
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
            />
            {errorText
              ? <p className={styles.fieldError} data-testid="tablet-settings-edit-invalid">{errorText}</p>
              : range && <p className={styles.range}>{range}</p>}
          </>
        )}

        {block && (
          <InlineMessage tone="warn" data-testid="tablet-settings-edit-blocked">{blockText(block, gate.activeState)}</InlineMessage>
        )}
        {hints.map((rule, index) => (
          <InlineMessage key={`hint-${index}`} tone="info" data-testid="tablet-settings-edit-hint">{rule.text[lang]}</InlineMessage>
        ))}
        {confirming && warnings.map((rule, index) => (
          <InlineMessage
            key={`warn-${index}`} tone="warn" title={i18n._('Please confirm')}
            data-testid="tablet-settings-edit-warning"
          >
            {rule.text[lang]}
          </InlineMessage>
        ))}
        {error && <InlineMessage tone="danger" data-testid="tablet-settings-edit-error">{error}</InlineMessage>}
        {/* Enter in the input submits through the form; the visible buttons are in the footer. */}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
    </Sheet>
  );
};

export default SettingEditDialog;
