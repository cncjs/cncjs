import React from 'react';
import ReactDOM from 'react-dom';
import i18n from 'app/lib/i18n';
import classNames from '../lib/cx';
import Icon from './Icon';
import styles from './Sheet.styl';

export interface SheetProps {
  open: boolean;
  /** Called for the scrim, the close button and Escape. */
  onClose: () => void;
  title: string;
  /** `bottom` slides up from the bottom edge (default); `center` is a dialog; `full` fills the screen height (editors that must work with the on-screen keyboard). */
  placement?: 'bottom' | 'center' | 'full';
  /** Hides the close button (use for confirmations that offer their own Cancel). */
  hideClose?: boolean;
  /** Sticky footer, e.g. the action row. */
  footer?: React.ReactNode;
  children?: React.ReactNode;
  'data-testid'?: string;
}

const FOCUSABLE = 'button:not([aria-disabled="true"]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Portal target inside the tablet root, so the design tokens apply. Falls back to inline rendering. */
const getPortalRoot = (): Element | null => (
  typeof document === 'undefined' ? null : document.querySelector('[data-tablet-portal]')
);

/**
 * Mounted only while open, so focus handling is plain lifecycle: remember the focused element,
 * move focus into the dialog, trap Tab inside, restore on close.
 */
class SheetBody extends React.Component<Omit<SheetProps, 'open'>> {
  private panel = React.createRef<HTMLDivElement>();

  private previouslyFocused: Element | null = null;

  componentDidMount() {
    this.previouslyFocused = document.activeElement;
    const panel = this.panel.current;
    if (panel) {
      // Prefer the first control in the body over the close button, but never leave focus outside.
      const first = panel.querySelector<HTMLElement>(`[data-sheet-body] ${FOCUSABLE}`);
      (first || panel).focus();
    }
    document.addEventListener('keydown', this.handleKeyDown, true);
  }

  componentWillUnmount() {
    document.removeEventListener('keydown', this.handleKeyDown, true);
    const previous = this.previouslyFocused;
    if (previous instanceof HTMLElement && document.contains(previous)) {
      previous.focus();
    }
  }

  private handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.props.onClose();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const panel = this.panel.current;
    if (!panel) {
      return;
    }
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  render() {
    const { title, placement = 'bottom', hideClose, footer, children, onClose } = this.props;
    return (
      <div className={classNames(styles.layer, styles[placement])} data-testid={this.props['data-testid']}>
        <div className={styles.scrim} onClick={onClose} aria-hidden="true" />
        <div
          ref={this.panel}
          className={styles.panel}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
        >
          <div className={styles.header}>
            <h2 className={styles.title}>{title}</h2>
            {!hideClose && (
              <button
                type="button"
                className={styles.close}
                aria-label={i18n._('Close')}
                data-testid="tablet-sheet-close"
                onClick={onClose}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
          <div className={styles.body} data-sheet-body>{children}</div>
          {footer && <div className={styles.footer}>{footer}</div>}
        </div>
      </div>
    );
  }
}

const Sheet = ({ open, ...rest }: SheetProps) => {
  if (!open) {
    return null;
  }
  const body = <SheetBody {...rest} />;
  const root = getPortalRoot();
  return root ? ReactDOM.createPortal(body, root) : body;
};

export default Sheet;
