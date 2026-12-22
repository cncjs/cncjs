import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import './breadcrumbs.css';

// Local replacement for `@trendmicro/react-breadcrumbs`. The stylesheet keeps the library's
// `breadcrumbs---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `breadcrumbs---${name}---x`;

const Breadcrumbs = ({ showLineSeparator = false, className, children }) => (
  <ol
    role="navigation"
    className={classNames(className, cls('breadcrumbs'), { [cls('line-separator')]: showLineSeparator })}
  >
    {children}
  </ol>
);

Breadcrumbs.propTypes = {
  showLineSeparator: PropTypes.bool
};

const BreadcrumbsItem = ({ className, active = false, ...props }) => (
  <li {...props} className={classNames(className, { [cls('active')]: active })} />
);

BreadcrumbsItem.propTypes = {
  active: PropTypes.bool
};

Breadcrumbs.Item = BreadcrumbsItem;

export default Breadcrumbs;
