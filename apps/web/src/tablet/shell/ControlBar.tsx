import React from 'react';
import i18n from 'app/lib/i18n';
import classNames from '../lib/cx';
import { canFeedHold, canResume } from '../lib/stateTone';
import { TouchButton } from '../ui';
import styles from './ControlBar.styl';

interface ControlBarProps {
  isOpen: boolean;
  /** Controller is Grbl (the only one the tablet UI drives). */
  supported: boolean;
  activeState: string;
  /** `dock`: wide row at the bottom of the content area (landscape). `rail`: stacked keys pinned to the nav rail (portrait). */
  layout: 'dock' | 'rail';
  onFeedHold: () => void;
  onResume: () => void;
  onReset: () => void;
}

/**
 * Persistent machine controls: Feed Hold / Resume in one contextual slot, and Reset.
 * Reset is a one-tap stop: no confirmation, ever. Only one ControlBar is mounted at a time (test ids are unique).
 */
const ControlBar = ({ isOpen, supported, activeState, layout, onFeedHold, onResume, onReset }: ControlBarProps) => {
  const resume = canResume(activeState);
  const active = isOpen && supported;
  const rail = layout === 'rail';
  const size = 'lg';

  return (
    <div
      className={classNames(styles.bar, rail ? styles.rail : styles.dock)}
      role="toolbar"
      aria-label={i18n._('Machine controls')}
    >
      {resume ? (
        <TouchButton
          className={styles.key}
          variant="primary"
          size={size}
          icon="run"
          stacked={rail}
          disabled={!active}
          data-testid="tablet-shell-resume"
          onClick={onResume}
        >
          {i18n._('Resume')}
        </TouchButton>
      ) : (
        <TouchButton
          className={styles.key}
          variant="warn"
          size={size}
          icon="pause"
          stacked={rail}
          disabled={!active || !canFeedHold(activeState)}
          data-testid="tablet-shell-feedhold"
          onClick={onFeedHold}
        >
          {i18n._('Feed Hold')}
        </TouchButton>
      )}
      <TouchButton
        className={styles.key}
        variant="danger"
        size={size}
        icon="reset"
        stacked={rail}
        disabled={!isOpen}
        aria-label={i18n._('Reset (stops the machine)')}
        data-testid="tablet-shell-reset"
        onClick={onReset}
      >
        {i18n._('Reset')}
      </TouchButton>
    </div>
  );
};

export default ControlBar;
