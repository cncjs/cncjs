import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { Children, Fragment, PureComponent, createContext, isValidElement, useContext } from 'react';
import { Button, ButtonGroup } from '../Buttons';
import './dropdown.css';

// Local replacement for `@trendmicro/react-dropdown`. The stylesheet keeps the library's
// `dropdown---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `dropdown---${name}---x`;

const KEY_TAB = 'Tab';
const KEY_ESCAPE = 'Escape';
const KEY_UP = 'ArrowUp';
const KEY_DOWN = 'ArrowDown';

const FOCUSABLE_ITEMS = '[role="menuitem"]:not([disabled])';

const DropdownContext = createContext({
  open: false,
  disabled: false,
  pullRight: false,
  toggle: () => {},
  select: () => {}
});

const hasActiveItem = (children) => Children.toArray(children).some((child) => {
  if (!isValidElement(child)) {
    return false;
  }
  if (child.type === Fragment) {
    return hasActiveItem(child.props.children);
  }
  return child.type === MenuItem && !!child.props.active; // eslint-disable-line no-use-before-define
});

class Dropdown extends PureComponent {
  static propTypes = {
    componentClass: PropTypes.oneOfType([PropTypes.string, PropTypes.func, PropTypes.object]),
    // The menu opens above the toggle
    dropup: PropTypes.bool,
    disabled: PropTypes.bool,
    // Controlled mode: pass `open` together with `onToggle`
    open: PropTypes.bool,
    // The menu is right-aligned to the toggle
    pullRight: PropTypes.bool,
    onToggle: PropTypes.func,
    onClose: PropTypes.func,
    // (eventKey, event) => any
    onSelect: PropTypes.func,
    onKeyDown: PropTypes.func
  };

  static defaultProps = {
    componentClass: ButtonGroup,
    dropup: false,
    disabled: false,
    pullRight: false
  };

  state = { open: false };

  root = null;

  focusOnOpen = null; // 'first' | 'last' | null

  setRoot = (node) => {
    this.root = node;
  };

  isOpen() {
    return this.props.open !== undefined ? this.props.open : this.state.open;
  }

  setOpen(open) {
    if (this.props.open === undefined) {
      this.setState({ open });
    }
    if (typeof this.props.onToggle === 'function') {
      this.props.onToggle(open);
    }
    if (!open && typeof this.props.onClose === 'function') {
      this.props.onClose();
    }
  }

  getToggle() {
    return this.root && this.root.querySelector(`.${cls('dropdown-toggle')}`);
  }

  getMenu() {
    return this.root && this.root.querySelector(`.${cls('dropdown-menu')}`);
  }

  getItems() {
    const menu = this.getMenu();
    return menu ? Array.from(menu.querySelectorAll(FOCUSABLE_ITEMS)) : [];
  }

  focusItem(step) {
    const items = this.getItems();
    if (items.length === 0) {
      return;
    }
    const activeIndex = items.indexOf(document.activeElement);
    if (step > 0) {
      items[(activeIndex >= items.length - 1) ? 0 : activeIndex + 1].focus();
    } else {
      items[(activeIndex <= 0) ? items.length - 1 : activeIndex - 1].focus();
    }
  }

  focusToggle() {
    const toggle = this.getToggle();
    if (toggle && toggle.focus) {
      toggle.focus();
    }
  }

  // Click outside of the dropdown or Escape closes the open menu
  handleDocumentClick = (event) => {
    if (event.button !== 0 || (this.root && this.root.contains(event.target))) {
      return;
    }
    this.setOpen(false);
  };

  handleDocumentKeyDown = (event) => {
    if (event.key !== KEY_ESCAPE) {
      return;
    }
    const menu = this.getMenu();
    if (menu && menu.contains(document.activeElement)) {
      this.focusToggle();
    }
    this.setOpen(false);
  };

  handleKeyDown = (event) => {
    if (typeof this.props.onKeyDown === 'function') {
      this.props.onKeyDown(event);
    }
    if (this.props.disabled || event.defaultPrevented) {
      return;
    }

    const open = this.isOpen();
    if (event.key === KEY_DOWN || event.key === KEY_UP) {
      event.preventDefault();
      if (!open) {
        this.focusOnOpen = (event.key === KEY_DOWN) ? 'first' : 'last';
        this.setOpen(true);
        return;
      }
      this.focusItem((event.key === KEY_DOWN) ? 1 : -1);
      return;
    }

    if (event.key === KEY_TAB && open) {
      this.setOpen(false);
    }
  };

  toggle = () => {
    if (this.props.disabled) {
      return;
    }
    this.setOpen(!this.isOpen());
  };

  select = (eventKey, event) => {
    if (typeof this.props.onSelect === 'function') {
      this.props.onSelect(eventKey, event);
    }
    this.setOpen(false);
  };

  getSnapshotBeforeUpdate() {
    // Remember whether the focus is inside the menu, because hiding the menu drops the focus
    const menu = this.getMenu();
    return !!(menu && menu.contains(document.activeElement));
  }

  componentDidUpdate(prevProps, prevState, focusWasInMenu) {
    const open = this.isOpen();
    const wasOpen = prevProps.open !== undefined ? prevProps.open : prevState.open;

    if (open && !wasOpen) {
      this.addListeners();
      if (this.focusOnOpen) {
        const items = this.getItems();
        const item = (this.focusOnOpen === 'first') ? items[0] : items[items.length - 1];
        if (item) {
          item.focus();
        }
        this.focusOnOpen = null;
      }
    } else if (!open && wasOpen) {
      this.removeListeners();
      if (focusWasInMenu) {
        this.focusToggle();
      }
    }
  }

  componentDidMount() {
    if (this.isOpen()) {
      this.addListeners();
    }
  }

  componentWillUnmount() {
    this.removeListeners();
  }

  addListeners() {
    document.addEventListener('click', this.handleDocumentClick);
    document.addEventListener('keydown', this.handleDocumentKeyDown);
  }

  removeListeners() {
    document.removeEventListener('click', this.handleDocumentClick);
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
  }

  render() {
    const {
      componentClass: Component,
      dropup,
      disabled,
      pullRight,
      open: openProp, // eslint-disable-line no-unused-vars
      onToggle, // eslint-disable-line no-unused-vars
      onClose, // eslint-disable-line no-unused-vars
      onSelect, // eslint-disable-line no-unused-vars
      onKeyDown, // eslint-disable-line no-unused-vars
      className,
      children,
      ...props
    } = this.props;
    const open = this.isOpen();

    if (Component === ButtonGroup) {
      props.dropdownOpen = open;
      props.innerRef = this.setRoot;
    } else {
      props.ref = this.setRoot;
    }

    return (
      <DropdownContext.Provider
        value={{
          open,
          disabled,
          pullRight,
          toggle: this.toggle,
          select: this.select
        }}
      >
        <Component
          {...props}
          onKeyDown={this.handleKeyDown}
          className={classNames(className, cls('dropdown'), {
            [cls('open')]: open,
            [cls('disabled')]: disabled,
            [cls('dropup')]: dropup
          })}
        >
          {children}
        </Component>
      </DropdownContext.Provider>
    );
  }
}

const DropdownToggle = ({
  componentClass: Component = Button,
  noCaret = false,
  className,
  children,
  onClick,
  ...props
}) => {
  const { open, disabled, toggle } = useContext(DropdownContext);

  if (Component === Button) {
    props.btnStyle = props.btnStyle || 'flat';
    props.btnSize = props.btnSize || 'md';
    props.dropdownToggle = true;
  }

  const empty = !children && !props.title;

  return (
    <Component
      aria-haspopup="true"
      aria-expanded={open}
      role="button"
      {...props}
      disabled={disabled}
      onClick={(event) => {
        if (typeof onClick === 'function') {
          onClick(event);
        }
        toggle(event);
      }}
      className={classNames(className, {
        [cls('dropdown-toggle')]: true,
        [cls('btn-link')]: props.btnStyle === 'link', // CSS selector ".btn-link:hover .caret"
        [cls('btn-lg')]: props.btnSize === 'lg' || props.btnSize === 'large',
        [cls('btn-md')]: props.btnSize === 'md' || props.btnSize === 'medium',
        [cls('btn-sm')]: props.btnSize === 'sm' || props.btnSize === 'small',
        [cls('btn-xs')]: props.btnSize === 'xs' || props.btnSize === 'extra-small',
        [cls('empty')]: empty
      })}
    >
      {children || props.title}
      {!noCaret && <span className={cls('caret')} />}
    </Component>
  );
};

DropdownToggle.propTypes = {
  componentClass: PropTypes.oneOfType([PropTypes.string, PropTypes.func, PropTypes.object]),
  btnSize: PropTypes.string,
  btnStyle: PropTypes.string,
  noCaret: PropTypes.bool,
  title: PropTypes.string,
  onClick: PropTypes.func
};

const DropdownMenu = ({
  componentClass: Component = 'div',
  className,
  style = {},
  children,
  ...props
}) => {
  const { pullRight } = useContext(DropdownContext);

  return (
    <Component
      {...props}
      role="menu"
      className={classNames(className, {
        [cls('dropdown-menu')]: true,
        [cls('selected')]: hasActiveItem(children),
        [cls('pull-right')]: !!pullRight
      })}
      style={style}
    >
      {children}
    </Component>
  );
};

DropdownMenu.propTypes = {
  componentClass: PropTypes.oneOfType([PropTypes.string, PropTypes.func, PropTypes.object])
};

const MenuItem = ({
  componentClass: Component = 'div',
  active = false,
  disabled = false,
  divider = false,
  eventKey,
  header = false,
  onClick,
  onSelect,
  onKeyDown,
  className,
  style,
  children,
  ...props
}) => {
  const context = useContext(DropdownContext);

  if (divider) {
    return (
      <Component
        {...props}
        role="separator"
        className={classNames(className, cls('divider'))}
        style={style}
      />
    );
  }

  if (header) {
    return (
      <Component
        {...props}
        role="heading"
        className={classNames(className, cls('header'))}
        style={style}
      >
        {children}
      </Component>
    );
  }

  const handleClick = (event) => {
    if (typeof onClick === 'function') {
      onClick(event);
    }
    if (disabled) {
      event.preventDefault();
      return;
    }
    if (typeof onSelect === 'function') {
      onSelect(eventKey, event);
    }
    context.select(eventKey, event);
  };

  const handleKeyDown = (event) => {
    if (typeof onKeyDown === 'function') {
      onKeyDown(event);
    }
    // Menu items are not buttons, so they need to be activated from the keyboard explicitly
    if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget && !disabled) {
      event.preventDefault();
      event.currentTarget.click();
    }
  };

  return (
    <Component
      role="presentation"
      className={classNames(className, cls('menu-item-wrapper'), {
        [cls('active')]: active,
        [cls('disabled')]: disabled
      })}
      style={style}
    >
      <div
        {...props}
        className={cls('menu-item')}
        disabled={disabled}
        role="menuitem"
        tabIndex="-1"
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        {children}
      </div>
    </Component>
  );
};

MenuItem.propTypes = {
  componentClass: PropTypes.oneOfType([PropTypes.string, PropTypes.func, PropTypes.object]),
  active: PropTypes.bool,
  disabled: PropTypes.bool,
  divider: PropTypes.bool,
  eventKey: PropTypes.any,
  header: PropTypes.bool,
  onClick: PropTypes.func,
  onSelect: PropTypes.func,
  onKeyDown: PropTypes.func
};

Dropdown.Toggle = DropdownToggle;
Dropdown.Menu = DropdownMenu;

export default Dropdown;
export { DropdownToggle, DropdownMenu, MenuItem };
