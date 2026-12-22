import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import i18n from 'app/lib/i18n';
import './modal.css';

// Local replacement for `@trendmicro/react-modal` (and its portal). The stylesheet keeps the library's
// `modal---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `modal---${name}---x`;

const SIZES = ['', 'xs', 'sm', 'md', 'lg', 'large', 'medium', 'small', 'extra-small'];

const sizeClass = (size) => ({
  'xs': cls('xs'),
  'sm': cls('sm'),
  'md': cls('md'),
  'lg': cls('lg'),
  'extra-small': cls('xs'),
  'small': cls('sm'),
  'medium': cls('md'),
  'large': cls('lg')
}[size]);

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

// Keep the page from scrolling while a modal is shown (nested modals share the lock)
let scrollLocks = 0;
const lockScrolling = () => {
  scrollLocks += 1;
  document.body.style.overflowY = 'hidden';
};
const unlockScrolling = () => {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) {
    document.body.style.overflowY = 'auto';
  }
};

const useScrollLock = (active) => {
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    lockScrolling();
    return unlockScrolling;
  }, [active]);
};

const Modal = ({
  onClose,
  show = true,
  showCloseButton = true,
  showOverlay = true,
  disableOverlay = false,
  overlayClassName,
  overlayStyle,
  size = '',
  className,
  children,
  ...props
}) => {
  const contentRef = useRef(null);

  useScrollLock(show);

  // Move the focus into the dialog and give it back to the previous element when it closes
  useEffect(() => {
    if (!show || !contentRef.current) {
      return undefined;
    }
    const previous = document.activeElement;
    if (!contentRef.current.contains(previous)) {
      contentRef.current.focus({ preventScroll: true });
    }
    return () => {
      if (previous && previous.isConnected && typeof previous.focus === 'function') {
        previous.focus({ preventScroll: true });
      }
    };
  }, [show]);

  if (!show) {
    return null;
  }

  const handleClose = (event) => {
    if (typeof onClose === 'function') {
      onClose(event);
    }
  };

  const handleKeyDown = (event) => {
    if (typeof props.onKeyDown === 'function') {
      props.onKeyDown(event);
    }
    if (event.defaultPrevented) {
      return;
    }

    if (event.key === 'Escape' && !disableOverlay) {
      event.stopPropagation(); // only the top-most modal closes
      handleClose(event);
      return;
    }

    // Trap Tab inside the dialog
    if (event.key === 'Tab' && contentRef.current) {
      const nodes = Array.from(contentRef.current.querySelectorAll(FOCUSABLE))
        .filter((node) => node.offsetParent !== null || node === document.activeElement);
      if (nodes.length === 0) {
        event.preventDefault();
        contentRef.current.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === contentRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const content = (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the dialog handles Escape and the Tab focus trap
    <div
      role="dialog"
      aria-modal={showOverlay ? 'true' : undefined}
      tabIndex={-1}
      {...props}
      ref={contentRef}
      className={classNames(className, cls('modal-content'), sizeClass(size), {
        [cls('close-button')]: showCloseButton
      })}
      onKeyDown={handleKeyDown}
    >
      {children}
      {showCloseButton && (
        <button
          type="button"
          aria-label={i18n._('Close')}
          className={cls('close')}
          onClick={handleClose}
        />
      )}
    </div>
  );

  if (!showOverlay) {
    return content;
  }

  const handleOverlayClick = (event) => {
    if (disableOverlay) {
      return;
    }
    const modified = event.metaKey || event.altKey || event.ctrlKey || event.shiftKey;
    // Only a click on the dimmed backdrop itself closes the modal
    if (!modified && event.button === 0 && event.target === event.currentTarget) {
      handleClose(event);
    }
  };

  return createPortal(
    <div data-reactportal="">
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Escape is handled by the dialog */}
      <div
        className={classNames(overlayClassName, cls('modal-overlay'), cls('centered'))}
        style={overlayStyle}
        onClick={handleOverlayClick}
      >
        {content}
      </div>
    </div>,
    document.body
  );
};

Modal.propTypes = {
  onClose: PropTypes.func,
  show: PropTypes.bool,
  showCloseButton: PropTypes.bool,
  showOverlay: PropTypes.bool,
  disableOverlay: PropTypes.bool,
  overlayClassName: PropTypes.string,
  overlayStyle: PropTypes.object,
  size: PropTypes.oneOf(SIZES)
};

const ModalHeader = ({ style, padding = true, className, ...props }) => (
  <div
    {...props}
    style={typeof padding === 'string' ? { ...style, padding } : style}
    className={classNames(className, cls('modal-header'), { [cls('padding')]: !!padding })}
  />
);

const ModalTitle = ({ className, ...props }) => (
  <div
    {...props}
    className={classNames(className, cls('modal-title'), {
      [cls('ellipsis')]: typeof props.children === 'string'
    })}
  />
);

const ModalBody = ({ style, padding = true, className, ...props }) => (
  <div
    {...props}
    style={typeof padding === 'string' ? { ...style, padding } : style}
    className={classNames(className, cls('modal-body'), { [cls('padding')]: !!padding })}
  />
);

const ModalFooter = ({ style, padding = true, className, ...props }) => (
  <div
    {...props}
    style={typeof padding === 'string' ? { ...style, padding } : style}
    className={classNames(className, cls('modal-footer'), { [cls('padding')]: !!padding })}
  />
);

const paddingPropTypes = {
  padding: PropTypes.oneOfType([PropTypes.bool, PropTypes.string])
};
ModalHeader.propTypes = paddingPropTypes;
ModalBody.propTypes = paddingPropTypes;
ModalFooter.propTypes = paddingPropTypes;

Modal.Header = ModalHeader;
Modal.Title = ModalTitle;
Modal.Body = ModalBody;
Modal.Footer = ModalFooter;

export default Modal;
