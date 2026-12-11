import PropTypes from 'prop-types';
import React from 'react';
import { Button } from 'app/components/Buttons';
import i18n from 'app/lib/i18n';
import styles from './index.styl';

// Shown when the serial port closed on its own (power loss, cable unplugged) rather than on request.
// Reconnecting is left to the operator, who should check the machine first.
const SerialPortLostBanner = ({ port, errorMessage, onReconnect, onDismiss }) => (
  <div className={styles.serialPortLostBanner}>
    <span role="alert">
      {i18n._('The connection to {{- port}} was lost. Check the machine before reconnecting.', { port })}
      {errorMessage && ` ${errorMessage}`}
    </span>
    <span className={styles.bannerActions}>
      <Button btnStyle="default" btnSize="sm" onClick={onReconnect}>
        {i18n._('Reconnect')}
      </Button>
      <button
        type="button"
        className="close"
        aria-label={i18n._('Close')}
        onClick={onDismiss}
      >
        &times;
      </button>
    </span>
  </div>
);

SerialPortLostBanner.propTypes = {
  port: PropTypes.string.isRequired,
  errorMessage: PropTypes.string,
  onReconnect: PropTypes.func.isRequired,
  onDismiss: PropTypes.func.isRequired
};

export default SerialPortLostBanner;
