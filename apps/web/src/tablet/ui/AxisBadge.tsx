import React from 'react';
import classNames from '../lib/cx';
import styles from './AxisBadge.styl';

export type AxisName = 'x' | 'y' | 'z' | 'a';

export interface AxisBadgeProps {
  axis: AxisName;
  /** `marker` (default): the letter with a colored bar below, as in the DRO. `chip`: letter on a tinted plate. */
  variant?: 'marker' | 'chip';
  /** `sm`: 28 px tinted tag for dense rows (Macros badges); only affects the `chip` variant. */
  size?: 'md' | 'sm';
  className?: string;
}

/** Axis letter in the axis color (X red, Y green, Z blue, A purple). Decorative: the letter is not the only label of a control. */
const AxisBadge = ({ axis, variant = 'marker', size = 'md', className }: AxisBadgeProps) => (
  <span className={classNames(styles.badge, styles[axis], styles[variant], { [styles.sm]: size === 'sm' && variant === 'chip' }, className)} aria-hidden="true">
    {axis.toUpperCase()}
    {variant === 'marker' && <i className={styles.bar} />}
  </span>
);

export default AxisBadge;
