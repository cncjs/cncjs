import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

const ROUND_PRECISION = 1000;

const getPercentage = (now, min, max) => {
  const percentage = ((now - min) / (max - min)) * 100;
  return Math.round(percentage * ROUND_PRECISION) / ROUND_PRECISION;
};

/**
 * Bootstrap 3 progress bar (replaces react-bootstrap's <ProgressBar>).
 * `className` and `style` apply to the outer `.progress` wrapper.
 */
const ProgressBar = ({
  min = 0,
  max = 100,
  now,
  label,
  bsStyle,
  striped = false,
  active = false,
  className,
  ...props
}) => (
  <div {...props} className={classNames(className, 'progress')}>
    <div
      role="progressbar"
      className={classNames('progress-bar', {
        [`progress-bar-${bsStyle}`]: !!bsStyle,
        'progress-bar-striped': active || striped,
        active
      })}
      style={{ width: `${getPercentage(now, min, max)}%` }}
      aria-valuenow={now}
      aria-valuemin={min}
      aria-valuemax={max}
    >
      {label}
    </div>
  </div>
);

ProgressBar.propTypes = {
  min: PropTypes.number,
  max: PropTypes.number,
  now: PropTypes.number,
  label: PropTypes.node,
  bsStyle: PropTypes.oneOf(['success', 'warning', 'danger', 'info']),
  striped: PropTypes.bool,
  active: PropTypes.bool,
  className: PropTypes.string
};

export default ProgressBar;
