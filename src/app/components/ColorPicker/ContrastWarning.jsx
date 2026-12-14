import PropTypes from 'prop-types';
import React from 'react';
import { getContrastRatio } from 'app/lib/color-utils';
import i18n from 'app/lib/i18n';

const ContrastWarning = ({ foreground, background, fontSize }) => {
  const ratio = getContrastRatio(foreground, background);
  const minimum = fontSize >= 24 ? 3 : 4.5;
  if (ratio >= minimum) {
    return null;
  }

  return (
    <small role="status" style={{ display: 'block', color: 'var(--color-warning-text)', margin: '4px 0' }}>
      <i aria-hidden="true" className="fa fa-exclamation-triangle" />{' '}
      {i18n._('Low contrast')} ({Math.floor(ratio * 100) / 100}:1 &lt; {minimum}:1)
    </small>
  );
};

ContrastWarning.propTypes = {
  foreground: PropTypes.string.isRequired,
  background: PropTypes.string.isRequired,
  fontSize: PropTypes.number.isRequired
};

export default ContrastWarning;
