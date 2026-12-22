import React from 'react';
import { splitPercent } from '../../lib/format';
import styles from './Percent.styl';

/** "100%" / "100 %" with the percent sign in the UI font and smaller, so the monospace face does not open a hole before it. */
const Percent = ({ value }: { value: number }) => {
  const { number, sign } = splitPercent(value);
  return (
    <>
      {number}
      <span className={styles.sign}>{sign}</span>
    </>
  );
};

export default Percent;
