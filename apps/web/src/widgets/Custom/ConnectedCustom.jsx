import PropTypes from 'prop-types';
import React from 'react';
import connectMachine from 'app/lib/machine/connectMachine';
import Custom from './Custom';
import { mapMachineToProps } from './selectors';

// connectMachine does not forward refs, so the widget gets the Custom instance via `contentRef`
const CustomContent = ({ contentRef, ...props }) => (
  <Custom ref={contentRef} {...props} />
);

CustomContent.propTypes = {
  contentRef: PropTypes.func
};

export default connectMachine(mapMachineToProps)(CustomContent);
