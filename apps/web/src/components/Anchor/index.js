import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';

const isTrivialHref = (href) => !href || href.trim() === '#';

// Local replacement for `@trendmicro/react-anchor`: an <a> that behaves like a button when it has
// no real href, and ignores clicks while disabled.
class Anchor extends PureComponent {
  static propTypes = {
    componentClass: PropTypes.oneOfType([PropTypes.func, PropTypes.string]),
    disabled: PropTypes.bool,
    href: PropTypes.string,
    onClick: PropTypes.func,
    role: PropTypes.string,
    style: PropTypes.object,
    tabIndex: PropTypes.oneOfType([PropTypes.number, PropTypes.string])
  };

  static defaultProps = {
    componentClass: 'a'
  };

  handleClick = (event) => {
    const { disabled, href, onClick } = this.props;

    if (disabled || isTrivialHref(href)) {
      event.preventDefault();
    }

    if (disabled) {
      event.stopPropagation();
      return;
    }

    if (onClick) {
      onClick(event);
    }
  };

  render() {
    const {
      href: hrefProp,
      role: roleProp,
      tabIndex: tabIndexProp,
      componentClass,
      style: styleProp,
      ...props
    } = this.props;
    const Component = componentClass || 'a';
    let href = hrefProp;
    let role = roleProp;
    let tabIndex = tabIndexProp;
    let style = styleProp;

    if (isTrivialHref(href)) {
      role = role || 'button';
      href = href || '';
    }

    if (this.props.disabled) {
      tabIndex = -1;
      style = { pointerEvents: 'none', ...style };
    }

    return (
      <Component
        {...props}
        role={role}
        href={href}
        style={style}
        tabIndex={tabIndex}
        onClick={this.handleClick}
      />
    );
  }
}

export default Anchor;
