import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Anchor from '../Anchor';
import './toggle-switch.css';

// Local replacement for `@trendmicro/react-toggle-switch`. The stylesheet keeps the library's
// `toggle-switch---<name>---x` class names.
const cls = (name) => `toggle-switch---${name}---x`;

class ToggleSwitch extends PureComponent {
  static propTypes = {
    checked: PropTypes.bool,
    disabled: PropTypes.bool,
    onChange: PropTypes.func,
    size: PropTypes.oneOf(['lg', 'large', 'sm', 'small'])
  };

  static defaultProps = {
    checked: false,
    disabled: false,
    size: 'lg'
  };

  state = {
    checked: this.props.checked,
    prevChecked: this.props.checked
  };

  // Follow the `checked` prop whenever it changes
  static getDerivedStateFromProps(props, state) {
    if (props.checked !== state.prevChecked) {
      return { checked: props.checked, prevChecked: props.checked };
    }
    return null;
  }

  get checked() {
    return this.state.checked;
  }

  handleChange = (event) => {
    event.preventDefault();

    if (this.props.disabled) {
      return;
    }

    if (typeof this.props.onChange === 'function') {
      this.props.onChange(event);
      return;
    }

    this.setState({ checked: !this.state.checked });
  };

  // The switch is an anchor acting as a button: Space activates it, too
  handleKeyDown = (event) => {
    if (event.key === ' ') {
      event.preventDefault();
      event.currentTarget.click();
    }
  };

  render() {
    const {
      className,
      disabled,
      size,
      checked, // eslint-disable-line no-unused-vars
      onChange, // eslint-disable-line no-unused-vars
      ...props
    } = this.props;
    const small = size === 'sm' || size === 'small';

    return (
      <Anchor
        aria-pressed={this.state.checked}
        {...props}
        className={classNames(
          className,
          cls('switch'),
          { [cls('switch-sm')]: small },
          { [cls('checked')]: this.state.checked }
        )}
        onClick={this.handleChange}
        onKeyDown={this.handleKeyDown}
      >
        <div
          className={classNames(
            cls('toggle'),
            { [cls('toggle-sm')]: small },
            cls('round'),
            { [cls('disabled')]: disabled }
          )}
        />
      </Anchor>
    );
  }
}

export default ToggleSwitch;
