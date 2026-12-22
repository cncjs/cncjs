/* eslint jsx-a11y/iframe-has-title: 0, react/iframe-missing-sandbox: 0 */
import PropTypes from 'prop-types';
import React, { forwardRef } from 'react';

// `{ allowScripts: true, allowSameOrigin: false }` -> 'allow-scripts'
const sandboxToString = (sandbox = {}) => Object.keys(sandbox)
  .filter((key) => sandbox[key])
  .map((key) => key.replace(/[A-Z]/g, '-$&').toLowerCase())
  .join(' ');

// Local replacement for `@trendmicro/react-iframe`: a borderless <iframe> that also accepts
// the `sandbox` flags as an object.
// The ref points at the <iframe> element.
const Iframe = forwardRef(({ style, ...props }, ref) => {
  if (props.sandbox === false) {
    delete props.sandbox;
  } else if (typeof props.sandbox === 'object') {
    props.sandbox = sandboxToString(props.sandbox);
  }

  return (
    <iframe
      {...props}
      ref={ref}
      style={{ borderWidth: 0, ...style }}
    />
  );
});

Iframe.displayName = 'Iframe';

Iframe.propTypes = {
  sandbox: PropTypes.oneOfType([
    PropTypes.bool,
    PropTypes.string,
    PropTypes.shape({
      allowForms: PropTypes.bool,
      allowModals: PropTypes.bool,
      allowPointerLock: PropTypes.bool,
      allowPopups: PropTypes.bool,
      allowSameOrigin: PropTypes.bool,
      allowScripts: PropTypes.bool,
      allowTopNavigation: PropTypes.bool
    })
  ]),
  style: PropTypes.object
};

export default Iframe;
