import React, { useEffect, useState } from 'react';
import i18n from 'app/lib/i18n';
import classNames from '../../lib/cx';
import {
  PRESET_COUNT, parseNumberInput, validatePresets, type PresetError,
} from '../../lib/prefs';
import { formatWord } from '../Jog/jogLogic';
import styles from './index.styl';

interface PresetEditorProps {
  /** Accessible name of one field is `<label> <n>`. */
  label: string;
  values: readonly number[];
  limits: { min: number; max: number };
  /** `tablet-settings-<testId>-<n>` (n from 1). */
  testId: string;
  /** Called with the sorted valid list. */
  onCommit: (values: number[]) => void;
}

const errorText = (error: PresetError, limits: { min: number; max: number }): string => {
  switch (error) {
  case 'range':
    return i18n._('Values must be between {{- min}} and {{- max}}.', { min: formatWord(limits.min), max: formatWord(limits.max) });
  case 'duplicate':
    return i18n._('Each value can be used once.');
  default:
    return i18n._('Enter numbers only.');
  }
};

/** Five number fields (one preset row). Commits on blur or Enter when the whole list is valid, sorted ascending. */
const PresetEditor = ({
  label, values, limits, testId, onCommit,
}: PresetEditorProps) => {
  const stored = values.map(formatWord);
  const [draft, setDraft] = useState<string[]>(stored);
  const [error, setError] = useState<PresetError | null>(null);
  const storedKey = stored.join('|');

  // A change from outside (restore, another unit, reset) replaces the draft.
  useEffect(() => {
    setDraft(storedKey.split('|'));
    setError(null);
  }, [storedKey]);

  const commit = (next: string[]) => {
    const result = validatePresets(next.map(parseNumberInput), limits);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setDraft(result.values.map(formatWord));
    if (result.values.join('|') !== values.join('|')) {
      onCommit(result.values);
    }
  };

  return (
    <div className={styles.presetEditor}>
      <div className={styles.presetFields}>
        {Array.from({ length: PRESET_COUNT }, (_, index) => (
          <input
            key={index}
            type="text"
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            className={classNames(styles.field, { [styles.invalid]: error !== null })}
            aria-label={`${label} ${index + 1}`}
            aria-invalid={error !== null}
            data-testid={`tablet-settings-${testId}-${index + 1}`}
            value={draft[index] ?? ''}
            onChange={(event) => {
              const next = [...draft];
              next[index] = event.target.value;
              setDraft(next);
            }}
            onBlur={() => commit(draft)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
          />
        ))}
      </div>
      {error && (
        <p className={styles.error} role="alert" data-testid={`tablet-settings-${testId}-error`}>
          {errorText(error, limits)}
        </p>
      )}
    </div>
  );
};

export default PresetEditor;
