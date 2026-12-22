import React from 'react';
import i18n from 'app/lib/i18n';
import { TouchButton } from '../ui';
import styles from './AlarmBanner.styl';

interface AlarmBannerProps {
  /** `unresponsive`: the port is open but the controller does not answer (server watchdog, B17.4). */
  kind: 'alarm' | 'door' | 'unresponsive';
  /** Offer `$H`. False when the controller has homing disabled (`$22=0`). */
  canHome: boolean;
  onUnlock: () => void;
  onHome: () => void;
  /** Close and reopen the port. */
  onReconnect?: () => void;
}

/** Full-width banner under the status bar. The Alarm variant carries the recovery actions. */
const AlarmBanner = ({ kind, canHome, onUnlock, onHome, onReconnect }: AlarmBannerProps) => {
  if (kind === 'unresponsive') {
    return (
      <div className={`${styles.banner} ${styles.alarm}`} role="alert" data-testid="tablet-shell-unresponsive-banner">
        <div className={styles.text}>
          <strong className={styles.title}>{i18n._('Controller not responding')}</strong>
          <span>{i18n._('No answer from the machine. Check the USB cable, then reconnect (this resets Grbl).')}</span>
        </div>
        <div className={styles.actions}>
          <TouchButton
            icon="refresh" size="lg" data-testid="tablet-shell-reconnect"
            onClick={onReconnect}
          >
            {i18n._('Reconnect')}
          </TouchButton>
        </div>
      </div>
    );
  }

  if (kind === 'door') {
    return (
      <div className={`${styles.banner} ${styles.door}`} role="alert" data-testid="tablet-shell-door-banner">
        <div className={styles.text}>
          <strong className={styles.title}>{i18n._('Door open')}</strong>
          <span>{i18n._('Close the door, then press Resume.')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.banner} ${styles.alarm}`} role="alert" data-testid="tablet-shell-alarm-banner">
      <div className={styles.text}>
        <strong className={styles.title}>{i18n._('Alarm: machine locked')}</strong>
        <span>{i18n._('Check the machine is clear, then unlock or home it.')}</span>
      </div>
      <div className={styles.actions}>
        <TouchButton
          icon="unlock" size="lg" data-testid="tablet-shell-unlock"
          onClick={onUnlock}
        >
          {i18n._('Unlock')}
        </TouchButton>
        {canHome && (
          <TouchButton
            icon="home" size="lg" data-testid="tablet-shell-home"
            onClick={onHome}
          >
            {i18n._('Home')}
          </TouchButton>
        )}
      </div>
    </div>
  );
};

export default AlarmBanner;
