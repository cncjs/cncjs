import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import './checkbox.css';

// Local replacement for `@trendmicro/react-checkbox`. The stylesheet keeps the library's
// `checkbox---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `checkbox---${name}---x`;
const noop = () => {};

class Checkbox extends PureComponent {
  static propTypes = {
    label: PropTypes.oneOfType([PropTypes.string, PropTypes.node]),
    inputClassName: PropTypes.string,
    inputStyle: PropTypes.object,
    disabled: PropTypes.bool,
    checked: PropTypes.bool,
    defaultChecked: PropTypes.bool,
    indeterminate: PropTypes.bool,
    defaultIndeterminate: PropTypes.bool,
    onChange: PropTypes.func,
    onClick: PropTypes.func
  };

  static defaultProps = {
    disabled: false,
    defaultIndeterminate: false
  };

  checkbox = null;

  get checked() {
    return this.checkbox ? this.checkbox.checked : null;
  }

  get indeterminate() {
    return this.checkbox ? this.checkbox.indeterminate : null;
  }

  setInputNode = (node) => {
    this.checkbox = node;
    if (node) {
      const { indeterminate, defaultIndeterminate } = this.props;
      node.indeterminate = (typeof indeterminate !== 'undefined') ? indeterminate : defaultIndeterminate;
    }
  };

  handleClick = (event) => {
    // A click clears the native indeterminate state; keep a controlled value in charge
    if (typeof this.props.indeterminate !== 'undefined') {
      this.checkbox.indeterminate = !!this.props.indeterminate;
    }
    if (typeof this.props.onClick === 'function') {
      this.props.onClick(event);
    }
  };

  render() {
    const {
      label,
      inputClassName,
      inputStyle,
      disabled,
      defaultIndeterminate, // eslint-disable-line no-unused-vars
      indeterminate, // eslint-disable-line no-unused-vars
      onChange = noop,
      onClick, // eslint-disable-line no-unused-vars
      className,
      style,
      children,
      ...props
    } = this.props;

    return (
      <label
        className={classNames(className, cls('control-checkbox'), { [cls('disabled')]: disabled })}
        style={style}
      >
        <input
          {...props}
          ref={this.setInputNode}
          type="checkbox"
          disabled={disabled}
          className={classNames(inputClassName, cls('input-checkbox'))}
          style={inputStyle}
          onChange={onChange}
          onClick={this.handleClick}
        />
        <i className={cls('control-indicator')} />
        {label ? <span className={cls('text-label')}>{label}</span> : null}
        {children}
      </label>
    );
  }
}

export { Checkbox };
