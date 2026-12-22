import PropTypes from 'prop-types';
import React, { forwardRef } from 'react';

// The ref points at the <img> element.
const Image = forwardRef(({ src = '', ...props }, ref) => (
  <img
    {...props}
    ref={ref}
    src={src}
    alt=""
  />
));

Image.displayName = 'Image';

Image.propTypes = {
  src: PropTypes.string
};

export default Image;
