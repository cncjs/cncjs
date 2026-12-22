import React from 'react';
import classNames from '../lib/cx';
import { dialGeometry, type DialDirection } from './dialGeometry';
import styles from './Dial.styl';

export interface DialProps {
  up: React.ReactNode;
  down: React.ReactNode;
  left: React.ReactNode;
  right: React.ReactNode;
  /** The round center key (Stop). */
  center: React.ReactNode;
  /** Diameter in px (default 300). */
  size?: number;
  className?: string;
  'data-testid'?: string;
}

/**
 * Round jog dial: a disc whose outer ring is split into four segment keys (up, right, down, left) around a round
 * center key with a clear gap. Layout only: the keys are buttons the screen passes in. Each direction key fills its
 * own bounding box (from `dialGeometry`, at least 72 px each way at the default size) and draws its ring segment
 * as SVG, which is also its hit area.
 */
const Dial = ({ up, down, left, right, center, size = 300, className, ...rest }: DialProps) => {
  const { stopSize, keys } = dialGeometry(size);
  const place = (direction: DialDirection): React.CSSProperties => ({
    left: keys[direction].left, top: keys[direction].top, width: keys[direction].width, height: keys[direction].height,
  });
  const offset = (size - stopSize) / 2;
  return (
    <div
      className={classNames(styles.dial, className)}
      style={{ width: size, height: size }}
      data-testid={rest['data-testid']}
    >
      <div className={styles.slot} style={place('up')}>{up}</div>
      <div className={styles.slot} style={place('down')}>{down}</div>
      <div className={styles.slot} style={place('left')}>{left}</div>
      <div className={styles.slot} style={place('right')}>{right}</div>
      <div className={styles.slot} style={{ left: offset, top: offset, width: stopSize, height: stopSize }}>{center}</div>
    </div>
  );
};

export default Dial;
