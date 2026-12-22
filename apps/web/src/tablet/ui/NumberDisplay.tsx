import React from 'react';
import classNames from '../lib/cx';
import { formatFixed } from '../lib/format';
import styles from './NumberDisplay.styl';

export interface NumberDisplayProps {
  value: number | null | undefined;
  /** Fixed number of decimals (default 3, the DRO precision for mm). */
  decimals?: number;
  unit?: string;
  size?: 'sm' | 'md' | 'lg' | 'dro' | 'xl';
  /** Always reserve the sign column so positive and negative values line up. Default true. */
  signColumn?: boolean;
  /** Show `+` for positive values (jog offsets). */
  showPlus?: boolean;
  className?: string;
  'data-testid'?: string;
}

/**
 * Tabular monospace numeral with a reserved sign column, fixed decimals and an optional unit suffix.
 * The element with the test id contains only the signed number (`-12.500`), so specs can parse it.
 * Unknown values render as dashes of the same width, never as 0.
 */
const NumberDisplay = ({
  value, decimals = 3, unit, size = 'md', signColumn = true, showPlus, className, ...rest
}: NumberDisplayProps) => {
  const text = formatFixed(value, decimals);
  const missing = text === null;
  const negative = !missing && text.charAt(0) === '-';
  const digits = missing ? `--.${'-'.repeat(decimals)}` : text.replace('-', '');
  const positiveSign = showPlus && !missing && !negative && Number(text) !== 0 ? '+' : '';
  const sign = negative ? '-' : positiveSign;

  return (
    <span className={classNames(styles.number, styles[size], className)}>
      <span className={styles.value} data-testid={rest['data-testid']}>
        {signColumn ? <span className={styles.sign}>{sign}</span> : sign}
        {digits}
      </span>
      {unit && <span className={styles.unit}>{unit}</span>}
    </span>
  );
};

export default NumberDisplay;
