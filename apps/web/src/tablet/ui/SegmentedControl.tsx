import React from 'react';
import classNames from '../lib/cx';
import styles from './SegmentedControl.styl';

export interface SegmentedOption<V extends string | number> {
  value: V;
  label: React.ReactNode;
  disabled?: boolean;
  testId?: string;
}

export interface SegmentedControlProps<V extends string | number> {
  options: ReadonlyArray<SegmentedOption<V>>;
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group (required: it has no visible label of its own). */
  'aria-label': string;
  disabled?: boolean;
  /** Equal-width segments that fill the row (default) or content-sized ones. */
  fill?: boolean;
  /** `segmented` (default): one sunken track. `chips`: separate mono pills (step and feed presets). */
  variant?: 'segmented' | 'chips';
  className?: string;
  'data-testid'?: string;
}

/** Single-choice selector (radio group semantics), 48 px high segments (chips 52). Step sizes, units, color mode. */
function SegmentedControl<V extends string | number>(props: SegmentedControlProps<V>) {
  const { options, value, onChange, disabled, fill = true, variant = 'segmented', className } = props;
  return (
    <div
      role="radiogroup"
      aria-label={props['aria-label']}
      data-testid={props['data-testid']}
      className={classNames(styles.group, { [styles.fill]: fill, [styles.chips]: variant === 'chips' }, className)}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const isDisabled = disabled || option.disabled;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={isDisabled || undefined}
            data-testid={option.testId}
            className={classNames(styles.segment, { [styles.selected]: selected })}
            onClick={() => {
              if (!isDisabled && !selected) {
                onChange(option.value);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
