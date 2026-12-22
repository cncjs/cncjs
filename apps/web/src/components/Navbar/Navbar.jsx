import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { createContext, useContext, useMemo, useState } from 'react';

const NavbarContext = createContext({ expanded: false, toggle: () => {} });

/**
 * Bootstrap 3 fixed-top inverse navbar (replaces react-bootstrap's <Navbar>).
 * Owns the collapsed/expanded state of the narrow-viewport menu.
 */
const Navbar = ({ fixedTop, fluid, inverse, className, children, ...props }) => {
  const [expanded, setExpanded] = useState(false);
  const context = useMemo(() => ({ expanded, toggle: () => setExpanded((value) => !value) }), [expanded]);

  return (
    <NavbarContext.Provider value={context}>
      <nav
        {...props}
        className={classNames(className, 'navbar', {
          'navbar-inverse': inverse,
          'navbar-fixed-top': fixedTop
        })}
      >
        <div className={fluid ? 'container-fluid' : 'container'}>
          {children}
        </div>
      </nav>
    </NavbarContext.Provider>
  );
};

Navbar.propTypes = {
  fixedTop: PropTypes.bool,
  fluid: PropTypes.bool,
  inverse: PropTypes.bool
};

const NavbarHeader = ({ className, ...props }) => (
  <div {...props} className={classNames(className, 'navbar-header')} />
);

const NavbarToggle = ({ className, onClick, ...props }) => {
  const { expanded, toggle } = useContext(NavbarContext);
  return (
    <button
      type="button"
      aria-expanded={expanded}
      {...props}
      className={classNames(className, 'navbar-toggle', { collapsed: !expanded })}
      onClick={(event) => {
        if (onClick) {
          onClick(event);
        }
        toggle();
      }}
    >
      <span className="sr-only">Toggle navigation</span>
      <span className="icon-bar" />
      <span className="icon-bar" />
      <span className="icon-bar" />
    </button>
  );
};

const NavbarCollapse = ({ className, ...props }) => {
  const { expanded } = useContext(NavbarContext);
  return (
    <div
      {...props}
      className={classNames(className, 'navbar-collapse', 'collapse', { in: expanded })}
    />
  );
};

Navbar.Header = NavbarHeader;
Navbar.Toggle = NavbarToggle;
Navbar.Collapse = NavbarCollapse;

export default Navbar;
