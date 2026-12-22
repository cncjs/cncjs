import React from 'react';
import classNames from '../lib/cx';
import type { StateTone } from '../lib/stateTone';
import styles from './StatusPill.styl';

export interface StatusPillProps {
  tone: StateTone;
  label: string;
  /** Second line, e.g. "decelerating". */
  detail?: string;
  size?: 'md' | 'lg';
  className?: string;
  'data-testid'?: string;
}

/** Solid state plate: color comes from `--t-state-<tone>-bg/-fg`, the label always says the state in words. */
const StatusPill = ({ tone, label, detail, size = 'md', className, ...rest }: StatusPillProps) => (
  <div
    className={classNames(styles.pill, styles[tone], styles[size], className)}
    role="status"
    data-tone={tone}
    data-testid={rest['data-testid']}
  >
    <span className={styles.label}>{label}</span>
    {detail && <span className={styles.detail}>{detail}</span>}
  </div>
);

export default StatusPill;
