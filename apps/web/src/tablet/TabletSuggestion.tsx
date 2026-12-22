import React from 'react';
import i18n from 'app/lib/i18n';
import {
  dismissTabletSuggestion,
  isSuggestionDismissed,
  isTouchPrimary,
  readUiMode,
  shouldSuggestTablet,
  switchUiMode,
} from './lib/uiMode';
import styles from './TabletSuggestion.styl';

interface TabletSuggestionProps {
  history: { push(path: string): void };
}

interface TabletSuggestionState {
  visible: boolean;
}

/**
 * Dismissible hint on the desktop UI for touch-primary devices with a tablet-sized viewport.
 * Dismissal (and choosing either UI explicitly) is remembered per device.
 */
class TabletSuggestion extends React.Component<TabletSuggestionProps, TabletSuggestionState> {
  state: TabletSuggestionState = {
    visible: shouldSuggestTablet({
      mode: readUiMode(),
      touchPrimary: isTouchPrimary(),
      viewportWidth: window.innerWidth,
      dismissed: isSuggestionDismissed(),
    }),
  };

  private dismiss = () => {
    dismissTabletSuggestion();
    this.setState({ visible: false });
  };

  private open = () => {
    switchUiMode('tablet', this.props.history);
  };

  render() {
    if (!this.state.visible) {
      return null;
    }
    return (
      <div
        className={styles.banner} role="region" aria-label={i18n._('Tablet UI suggestion')}
        data-testid="tablet-suggestion"
      >
        <i aria-hidden="true" className={`fa fa-tablet ${styles.icon}`} />
        <span className={styles.text}>{i18n._('Using a tablet? Try the touch-friendly Tablet UI.')}</span>
        <button
          type="button" className={styles.primary} data-testid="tablet-suggestion-open"
          onClick={this.open}
        >
          {i18n._('Open Tablet UI')}
        </button>
        <button
          type="button" className={styles.dismiss} aria-label={i18n._('Dismiss')}
          data-testid="tablet-suggestion-dismiss" onClick={this.dismiss}
        >
          {i18n._('Not now')}
        </button>
      </div>
    );
  }
}

export default TabletSuggestion;
