import PropTypes from 'prop-types';
import React from 'react';

const PositionLabel = ({ value, color }) => {
  value = String(value);
  return (
    <div style={{ fontSize: 24, padding: 5, textAlign: 'right', color }}>
      <span>{value.split('.')[0]}</span>
      <span>.</span>
      <span>{value.split('.')[1]}</span>
    </div>
  );
};

PositionLabel.propTypes = {
  value: PropTypes.oneOfType([
    PropTypes.number,
    PropTypes.string
  ]),
  color: PropTypes.string
};

export default PositionLabel;
