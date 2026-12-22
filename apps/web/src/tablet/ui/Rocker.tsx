import React from 'react';
import classNames from '../lib/cx';
import type { AxisName } from './AxisBadge';
import styles from './Rocker.styl';

export interface RockerProps {
  /** Upper half (e.g. the Z+ button). */
  top: React.ReactNode;
  /** Lower half (e.g. the Z- button). */
  bottom: React.ReactNode;
  /** Tints the edge with the axis color. */
  axis?: AxisName;
  /** Height in px (default 280). Each half stays at least 72 px high for touch. */
  height?: number;
  className?: string;
  'data-testid'?: string;
}

/**
 * A vertical two-key rocker in a pill (the Z axis of the Jog screen). Layout only: the halves are
 * the buttons the screen passes in (HoldButton or TouchButton with `className={rockerStyles.key}` is not needed:
 * the rocker styles any direct `button` child to fill its half).
 */
const Rocker = ({ top, bottom, axis, height = 280, className, ...rest }: RockerProps) => (
  <div
    className={classNames(styles.rocker, axis && styles[axis], className)}
    style={{ height }}
    data-testid={rest['data-testid']}
  >
    <div className={styles.half}>{top}</div>
    <div className={classNames(styles.half, styles.lower)}>{bottom}</div>
  </div>
);

export default Rocker;
