/* eslint react/no-multi-comp: 0 */ // the wrapper replaces a multi-component library and keeps its module layout
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { Component } from 'react';
import Anchor from '../Anchor';
import './notifications.css';

// Local replacement for `@trendmicro/react-notifications`. The stylesheet keeps the library's
// `notifications---<name>---x` class names.
const cls = (name) => `notifications---${name}---x`;

class Notification extends Component {
  static propTypes = {
    type: PropTypes.oneOf(['', 'error', 'success', 'warning', 'info']),
    show: PropTypes.bool,
    defaultShow: PropTypes.bool,
    dismissible: PropTypes.bool,
    // Dismiss automatically after this many milliseconds
    autoDismiss: PropTypes.oneOfType([PropTypes.number, PropTypes.bool]),
    onDismiss: PropTypes.func
  };

  static defaultProps = {
    type: '',
    dismissible: true,
    autoDismiss: false,
    onDismiss: () => {}
  };

  state = {
    show: this.props.defaultShow === undefined ? true : this.props.defaultShow
  };

  dismissTimer = null;

  isVisible() {
    return (this.props.show !== undefined) ? this.props.show : this.state.show;
  }

  scheduleDismiss() {
    const { autoDismiss } = this.props;
    if (!this.isVisible() || typeof autoDismiss !== 'number' || autoDismiss <= 0) {
      return;
    }
    this.clearDismissTimer();
    this.dismissTimer = setTimeout(this.dismiss, autoDismiss);
  }

  clearDismissTimer() {
    if (this.dismissTimer) {
      clearTimeout(this.dismissTimer);
      this.dismissTimer = null;
    }
  }

  dismiss = () => {
    if (typeof this.props.onDismiss === 'function') {
      this.props.onDismiss();
    }
    this.setState({ show: false });
  };

  componentDidMount() {
    this.scheduleDismiss();
  }

  componentDidUpdate() {
    this.scheduleDismiss();
  }

  componentWillUnmount() {
    this.clearDismissTimer();
  }

  render() {
    const {
      type,
      dismissible,
      className,
      children,
      show, // eslint-disable-line no-unused-vars
      defaultShow, // eslint-disable-line no-unused-vars
      autoDismiss, // eslint-disable-line no-unused-vars
      onDismiss, // eslint-disable-line no-unused-vars
      ...props
    } = this.props;
    const visible = this.isVisible();

    return (
      <div
        {...props}
        className={classNames(className, cls('notification'), {
          [cls('fade')]: true,
          [cls('in')]: visible,
          [cls('dismissed')]: !visible,
          [cls('error')]: type === 'error',
          [cls('warning')]: type === 'warning',
          [cls('info')]: type === 'info',
          [cls('success')]: type === 'success'
        })}
      >
        {visible && (
          <i
            className={classNames(cls('icon'), {
              [cls('icon-error')]: type === 'error',
              [cls('icon-warning')]: type === 'warning',
              [cls('icon-info')]: type === 'info',
              [cls('icon-success')]: type === 'success'
            })}
          />
        )}
        {dismissible && visible && (
          <Anchor
            onClick={this.dismiss}
            className={cls('btn-dismiss')}
          />
        )}
        {visible && children}
      </div>
    );
  }
}

class ToastNotification extends Component {
  static propTypes = {
    ...Notification.propTypes
  };

  static defaultProps = {
    ...Notification.defaultProps
  };

  render() {
    const { className, ...props } = this.props;

    return (
      <Notification
        {...props}
        className={classNames(className, cls('toast-notification'))}
      />
    );
  }
}

export { Notification, ToastNotification };
