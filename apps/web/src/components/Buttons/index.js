import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent, cloneElement } from 'react';
import './buttons.css';

// Local replacement for `@trendmicro/react-buttons`. The stylesheet keeps the library's
// `buttons---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `buttons---${name}---x`;

const btnSizes = ['lg', 'md', 'sm', 'xs', 'large', 'medium', 'small', 'extra-small'];
const btnStyles = ['default', 'primary', 'danger', 'emphasis', 'border', 'flat', 'link'];

class Button extends PureComponent {
  static propTypes = {
    componentClass: PropTypes.oneOfType([PropTypes.func, PropTypes.string]),
    type: PropTypes.oneOf(['button', 'reset', 'submit']),
    btnSize: PropTypes.oneOf(btnSizes),
    btnStyle: PropTypes.oneOf(btnStyles),
    active: PropTypes.bool,
    hover: PropTypes.bool,
    focus: PropTypes.bool,
    disabled: PropTypes.bool,
    block: PropTypes.bool,
    compact: PropTypes.bool,
    iconOnly: PropTypes.bool, // alias of compact
    // Set automatically when the button is used as a Dropdown toggle
    dropdownToggle: PropTypes.bool
  };

  static defaultProps = {
    componentClass: 'button',
    type: 'button',
    btnSize: 'md',
    btnStyle: 'default',
    active: false,
    hover: false,
    focus: false,
    disabled: false,
    block: false,
    compact: false,
    iconOnly: false,
    dropdownToggle: false
  };

  render() {
    const {
      className,
      componentClass: Component,
      type,
      btnSize,
      btnStyle,
      active,
      hover,
      focus,
      disabled,
      block,
      compact,
      iconOnly,
      dropdownToggle,
      ...props
    } = this.props;

    const classes = {
      [cls('btn')]: true,
      [cls('btn-lg')]: btnSize === 'large' || btnSize === 'lg',
      [cls('btn-md')]: btnSize === 'medium' || btnSize === 'md',
      [cls('btn-sm')]: btnSize === 'small' || btnSize === 'sm',
      [cls('btn-xs')]: btnSize === 'extra-small' || btnSize === 'xs',
      [cls('btn-default')]: btnStyle === 'default',
      [cls('btn-primary')]: btnStyle === 'primary',
      [cls('btn-danger')]: btnStyle === 'danger' || btnStyle === 'emphasis',
      [cls('btn-border')]: btnStyle === 'border' || btnStyle === 'flat',
      [cls('btn-link')]: btnStyle === 'link',
      [cls('btn-block')]: block,
      [cls('btn-compact')]: compact || iconOnly,
      [cls('hover')]: hover,
      [cls('active')]: active,
      [cls('focus')]: focus,
      [cls('dropdown-toggle')]: dropdownToggle
    };

    return (
      <Component
        {...props}
        type={type}
        className={classNames(className, classes)}
        disabled={disabled}
      />
    );
  }
}

const ButtonGroup = ({
  btnSize,
  btnStyle,
  vertical = false,
  dropdownOpen = false,
  children,
  className,
  innerRef,
  ...props
}) => {
  const classes = {
    [cls('btn-group')]: true,
    [cls('btn-group-lg')]: btnSize === 'large' || btnSize === 'lg',
    [cls('btn-group-md')]: btnSize === 'medium' || btnSize === 'md',
    [cls('btn-group-sm')]: btnSize === 'small' || btnSize === 'sm',
    [cls('btn-group-xs')]: btnSize === 'extra-small' || btnSize === 'xs',
    [cls('btn-group-vertical')]: vertical,
    [cls('open')]: dropdownOpen
  };

  return (
    <div {...props} ref={innerRef} className={classNames(className, classes)}>
      {React.Children.map(children, (child) => {
        if (React.isValidElement(child) && child.type === Button) {
          const childProps = {};
          if (btnSizes.indexOf(btnSize) >= 0) {
            childProps.btnSize = btnSize;
          }
          if (btnStyles.indexOf(btnStyle) >= 0) {
            childProps.btnStyle = btnStyle;
          }
          return cloneElement(child, childProps);
        }
        return child;
      })}
    </div>
  );
};

ButtonGroup.propTypes = {
  btnSize: PropTypes.oneOf(btnSizes),
  btnStyle: PropTypes.oneOf(btnStyles),
  vertical: PropTypes.bool,
  // Ref callback of the root element (the Dropdown uses it to find its DOM node)
  innerRef: PropTypes.func,
  // Set automatically when the group is the root of a Dropdown
  dropdownOpen: PropTypes.bool
};

const ButtonToolbar = ({ className, ...props }) => (
  <div {...props} className={classNames(className, cls('btn-toolbar'))} />
);

export { Button, ButtonGroup, ButtonToolbar };
