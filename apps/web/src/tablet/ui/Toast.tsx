import React from 'react';
import i18n from 'app/lib/i18n';
import Icon from './Icon';
import { type ToastItem, toasts } from './toastStore';
import styles from './Toast.styl';

interface ToastHostState {
  items: ToastItem[];
}

/** Renders the toast queue. The shell mounts exactly one. Polite live region: toasts never steal focus. */
interface ToastHostProps {
  /** Space in px to keep free at the bottom (a docked control bar). */
  bottomOffset?: number;
}

class ToastHost extends React.Component<ToastHostProps, ToastHostState> {
  state: ToastHostState = { items: toasts.getToasts() };

  private unsubscribe: (() => void) | null = null;

  componentDidMount() {
    this.unsubscribe = toasts.subscribe((items) => this.setState({ items }));
  }

  componentWillUnmount() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  render() {
    return (
      <div
        className={styles.host} role="status" aria-live="polite"
        style={this.props.bottomOffset ? { bottom: this.props.bottomOffset } : undefined}
        data-testid="tablet-toasts"
      >
        {this.state.items.map((item) => (
          <div key={item.id} className={`${styles.toast} ${styles[item.tone]}`} data-testid="tablet-toast">
            <span className={styles.text}>{item.message}</span>
            <button
              type="button"
              className={styles.dismiss}
              aria-label={i18n._('Dismiss')}
              onClick={() => toasts.dismiss(item.id)}
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        ))}
      </div>
    );
  }
}

export default ToastHost;
