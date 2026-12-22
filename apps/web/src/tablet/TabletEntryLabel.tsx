import React from 'react';
import i18n from 'app/lib/i18n';
import styles from './TabletSuggestion.styl';

/** Label of the desktop Header's "Tablet UI" menu entry: a tablet glyph in the Cockpit accent color. */
const TabletEntryLabel = () => (
  <span className={styles.entry}>
    <i aria-hidden="true" className={`fa fa-fw fa-tablet ${styles.entryIcon}`} />
    {i18n._('Tablet UI')}
  </span>
);

export default TabletEntryLabel;
