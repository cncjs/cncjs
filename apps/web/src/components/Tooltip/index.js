import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent, cloneElement, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './tooltip.css';

// Local replacement for `@trendmicro/react-tooltip` (which sat on `rc-trigger`).
// The stylesheet keeps the library's class names (`tooltip---<name>---x`, `tm-tooltip-placement-*`).
const cls = (name) => `tooltip---${name}---x`;

// [popup point, target point, [x offset, y offset]]; points are "<t|c|b><l|c|r>"
const PLACEMENTS = {
  left: ['cr', 'cl', [-4, 0]],
  right: ['cl', 'cr', [4, 0]],
  top: ['bc', 'tc', [0, -4]],
  bottom: ['tc', 'bc', [0, 4]],
  topLeft: ['bl', 'tl', [0, -4]],
  leftTop: ['br', 'tl', [-4, 0]],
  topRight: ['br', 'tr', [0, -4]],
  rightTop: ['bl', 'tr', [4, 0]],
  bottomRight: ['tr', 'br', [0, 4]],
  rightBottom: ['tl', 'br', [4, 0]],
  bottomLeft: ['tl', 'bl', [0, 4]],
  leftBottom: ['tr', 'bl', [-4, 0]]
};

const pointOf = (rect, point) => {
  const y = { t: rect.top, c: rect.top + rect.height / 2, b: rect.bottom }[point[0]];
  const x = { l: rect.left, c: rect.left + rect.width / 2, r: rect.right }[point[1]];
  return { x, y };
};

// Popup rendered into <body>, aligned to the target element and kept inside the viewport
const Popup = ({ target, placement, className, style, onMouseEnter, onMouseLeave, children }) => {
  const ref = useRef(null);
  const [position, setPosition] = useState(null);

  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup || !target) {
      return;
    }
    const [popupPoint, targetPoint, [dx, dy]] = PLACEMENTS[placement] || PLACEMENTS.right;
    const targetRect = target.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    const anchor = pointOf(targetRect, targetPoint);
    const origin = pointOf({
      left: 0, top: 0, right: popupRect.width, bottom: popupRect.height, width: popupRect.width, height: popupRect.height
    }, popupPoint);

    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    // The popup's own margin is added on top of `left`/`top`; align the border box like rc-align did
    const popupStyle = window.getComputedStyle(popup);
    let left = anchor.x - origin.x + dx - (parseFloat(popupStyle.marginLeft) || 0);
    let top = anchor.y - origin.y + dy - (parseFloat(popupStyle.marginTop) || 0);
    left = Math.max(0, Math.min(left, viewportWidth - popupRect.width));
    top = Math.max(0, Math.min(top, viewportHeight - popupRect.height));

    setPosition({ left: left + window.pageXOffset, top: top + window.pageYOffset });
  }, [target, placement, children]);

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className={className}
      style={{
        ...style,
        left: position ? position.left : 0,
        top: position ? position.top : 0,
        visibility: position ? undefined : 'hidden'
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {children}
    </div>,
    document.body
  );
};

Popup.propTypes = {
  target: PropTypes.any,
  placement: PropTypes.string,
  className: PropTypes.string,
  style: PropTypes.object,
  onMouseEnter: PropTypes.func,
  onMouseLeave: PropTypes.func
};

class BaseTooltip extends PureComponent {
  static propTypes = {
    placement: PropTypes.string,
    disabled: PropTypes.bool, // To disable the tooltip
    hideOnClick: PropTypes.bool, // Hide the tooltip when the target is clicked
    enterDelay: PropTypes.number, // Delay (ms) before the popup appears
    leaveDelay: PropTypes.number, // Delay (ms) between leaving the target and the popup disappearing
    tooltipClassName: PropTypes.string, // Applied to the popup itself
    tooltipStyle: PropTypes.object,
    content: PropTypes.oneOfType([PropTypes.node, PropTypes.func]).isRequired
  };

  static defaultProps = {
    disabled: false,
    hideOnClick: false,
    enterDelay: 0,
    leaveDelay: 0
  };

  state = { visible: false, target: null };

  timer = null;

  componentDidUpdate(prevProps) {
    if (this.props.disabled && !prevProps.disabled) {
      this.hide(0);
    }
  }

  componentWillUnmount() {
    this.clearTimer();
  }

  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  show(target, delay) {
    this.clearTimer();
    if (this.props.disabled) {
      return;
    }
    if (delay > 0) {
      this.timer = setTimeout(() => this.setState({ visible: true, target }), delay);
    } else {
      this.setState({ visible: true, target });
    }
  }

  hide(delay) {
    this.clearTimer();
    if (delay > 0) {
      this.timer = setTimeout(() => this.setState({ visible: false }), delay);
    } else {
      this.setState({ visible: false });
    }
  }

  // The trigger events are attached to the child element (like the library did), and the element
  // that received the event becomes the target the popup is aligned to.
  chain = (name, handler) => (event) => {
    const { children } = this.props;
    if (children && children.props && typeof children.props[name] === 'function') {
      children.props[name](event);
    }
    handler(event);
  };

  handleEnter = (event) => this.show(event.currentTarget, this.props.enterDelay);

  handlePopupEnter = () => this.show(this.state.target, 0);

  handleLeave = () => this.hide(this.props.leaveDelay);

  // Only keyboard focus shows the tooltip (a mouse click focuses, too, but hovering already covers it)
  handleFocus = (event) => {
    const { currentTarget, target } = event;
    if (target && typeof target.matches === 'function' && target.matches(':focus-visible')) {
      this.show(currentTarget, this.props.enterDelay);
    }
  };

  handleClick = () => {
    if (this.props.hideOnClick) {
      this.hide(0);
    }
  };

  handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      this.hide(0);
    }
  };

  render() {
    const {
      children,
      placement,
      content,
      disabled,
      tooltipClassName,
      tooltipStyle
    } = this.props;
    const { visible, target } = this.state;

    if (disabled || !React.isValidElement(children)) {
      return children;
    }

    return (
      <>
        {cloneElement(children, {
          onMouseEnter: this.chain('onMouseEnter', this.handleEnter),
          onMouseLeave: this.chain('onMouseLeave', this.handleLeave),
          onFocus: this.chain('onFocus', this.handleFocus),
          onBlur: this.chain('onBlur', this.handleLeave),
          onClick: this.chain('onClick', this.handleClick),
          onKeyDown: this.chain('onKeyDown', this.handleKeyDown)
        })}
        {visible && target && (
          <Popup
            target={target}
            placement={placement}
            className={classNames(
              'tm-tooltip',
              `tm-tooltip-placement-${placement}`,
              this.popupClassName,
              tooltipClassName
            )}
            style={tooltipStyle}
            onMouseEnter={this.handlePopupEnter}
            onMouseLeave={this.handleLeave}
          >
            {this.renderPopupContent(typeof content === 'function' ? content() : content)}
          </Popup>
        )}
      </>
    );
  }
}

export class Tooltip extends BaseTooltip {
  static defaultProps = {
    ...BaseTooltip.defaultProps,
    placement: 'right'
  };

  popupClassName = cls('tooltip');

  renderPopupContent(content) {
    return [
      <div key="arrow" className={classNames('tm-tooltip-arrow', cls('tooltip-arrow'))} />,
      <div key="content" className={classNames('tm-tooltip-inner', cls('tooltip-inner'))}>{content}</div>
    ];
  }
}

export class Infotip extends BaseTooltip {
  static defaultProps = {
    ...BaseTooltip.defaultProps,
    placement: 'rightBottom'
  };

  popupClassName = 'tooltip---tooltip---i';

  renderPopupContent(content) {
    return [
      <div key="arrow" className="tm-tooltip-arrow" />,
      <div key="content" className={classNames('tm-tooltip-inner', cls('tooltip-inner'), cls('tooltip-inner-light'))}>{content}</div>
    ];
  }
}
