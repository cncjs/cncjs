/* eslint react/no-multi-comp: 0 */ // the wrapper replaces a multi-component library and keeps its module layout
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent, cloneElement } from 'react';
import Anchor from '../Anchor';
import './navs.css';

// Local replacement for `@trendmicro/react-navs` (Nav and NavItem). The stylesheet keeps the
// library's `navs---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `navs---${name}---x`;

class NavItem extends PureComponent {
  static propTypes = {
    active: PropTypes.bool,
    disabled: PropTypes.bool,
    // Value passed to the `onSelect` handler
    eventKey: PropTypes.any,
    href: PropTypes.string,
    onClick: PropTypes.func,
    onSelect: PropTypes.func,
    role: PropTypes.string
  };

  static defaultProps = {
    active: false,
    disabled: false
  };

  handleClick = (event) => {
    if (typeof this.props.onClick === 'function') {
      this.props.onClick(event);
    }
    if (this.props.onSelect) {
      event.preventDefault();
      if (!this.props.disabled) {
        this.props.onSelect(this.props.eventKey, event);
      }
    }
  };

  render() {
    const {
      active,
      disabled,
      onClick, // eslint-disable-line no-unused-vars
      onSelect, // eslint-disable-line no-unused-vars
      eventKey, // eslint-disable-line no-unused-vars
      activeKey, // eslint-disable-line no-unused-vars
      activeHref, // eslint-disable-line no-unused-vars
      className,
      style,
      ...props
    } = this.props;

    if (props.role === 'tab') {
      props['aria-selected'] = active;
    }

    return (
      <li
        role="presentation"
        className={classNames(className, { [cls('active')]: active }, { [cls('disabled')]: disabled })}
        style={style}
      >
        <Anchor
          {...props}
          disabled={disabled}
          onClick={this.handleClick}
        />
      </li>
    );
  }
}

class Nav extends PureComponent {
  static propTypes = {
    // Marks the child NavItem with a matching `href` as active
    activeHref: PropTypes.string,
    // Marks the child NavItem with a matching `eventKey` as active (wins over `activeHref`)
    activeKey: PropTypes.any,
    navStyle: PropTypes.oneOf(['navbar', 'tabs', 'light-tabs', 'panel-tabs']),
    justified: PropTypes.bool,
    stacked: PropTypes.bool,
    onSelect: PropTypes.func,
    role: PropTypes.string
  };

  static defaultProps = {
    navStyle: 'tabs',
    justified: false,
    stacked: false
  };

  isActive({ props }, activeKey, activeHref) {
    if (props.active) {
      return true;
    }
    if (activeKey !== undefined && activeKey !== null && props.eventKey === activeKey) {
      return true;
    }
    return !!(activeHref && props.href === activeHref);
  }

  render() {
    const {
      navStyle,
      justified,
      stacked,
      onSelect,
      role,
      className,
      children,
      activeKey,
      activeHref,
      ...props
    } = this.props;

    const classes = {
      [cls('nav')]: true,
      [cls('nav-tabs')]: navStyle === 'tabs',
      [cls('nav-tabs-bordered')]: navStyle === 'tabs' && !justified && !stacked,
      [cls('nav-light-tabs')]: navStyle === 'light-tabs',
      [cls('nav-panel-tabs')]: navStyle === 'panel-tabs',
      [cls('nav-justified')]: justified || navStyle === 'panel-tabs',
      [cls('nav-stacked')]: stacked
    };

    return (
      <ul {...props} role={role} className={classNames(className, classes)}>
        {React.Children.map(children, (child) => {
          if (!React.isValidElement(child)) {
            return child;
          }
          return cloneElement(child, {
            active: this.isActive(child, activeKey, activeHref),
            activeKey,
            activeHref,
            onSelect: (eventKey, event) => {
              if (typeof child.props.onSelect === 'function') {
                child.props.onSelect(eventKey, event);
              }
              if (typeof onSelect === 'function') {
                onSelect(eventKey, event);
              }
            }
          });
        })}
      </ul>
    );
  }
}

export { Nav, NavItem };
