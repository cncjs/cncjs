import React from 'react';
import { Button } from 'app/components/Buttons';
import i18n from 'app/lib/i18n';
import { reloadPage } from 'app/lib/reload-page';
import styles from './index.styl';

const ServerConnectionBanner = () => (
  <div className={styles.serverConnectionBanner}>
    <span role="status">
      {i18n._('Disconnected from the server.')}
    </span>
    <Button btnStyle="default" btnSize="sm" onClick={reloadPage}>
      {i18n._('Reload')}
    </Button>
  </div>
);

export default ServerConnectionBanner;
