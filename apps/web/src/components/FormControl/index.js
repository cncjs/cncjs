import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import './form-control.css';

// Local replacement for `@trendmicro/react-form-control`. The stylesheet keeps the library's
// `form-control---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `form-control---${name}---x`;

const sizePropType = PropTypes.oneOf(['lg', 'md', 'sm', 'xs', 'large', 'medium', 'small', 'extra-small']);
const tagPropType = PropTypes.oneOfType([PropTypes.string, PropTypes.func, PropTypes.object]);

const FormControl = ({ className, fcSize = 'md', tag: Tag = 'div', ...props }) => (
  <Tag
    {...props}
    className={classNames(className, cls('form-control'), {
      [cls('form-control-lg')]: fcSize === 'lg' || fcSize === 'large',
      [cls('form-control-md')]: !fcSize || fcSize === 'md' || fcSize === 'medium',
      [cls('form-control-sm')]: fcSize === 'sm' || fcSize === 'small',
      [cls('form-control-xs')]: fcSize === 'xs' || fcSize === 'extra-small'
    })}
  />
);

FormControl.propTypes = {
  tag: tagPropType,
  fcSize: sizePropType
};

const Input = ({ tag = 'input', fcSize = 'md', ...props }) => (
  <FormControl {...props} tag={tag} fcSize={fcSize} />
);

Input.propTypes = FormControl.propTypes;

const Select = ({ className, tag = 'select', fcSize = 'md', ...props }) => (
  <FormControl {...props} tag={tag} fcSize={fcSize} className={classNames(className, cls('select'))} />
);

Select.propTypes = FormControl.propTypes;

const Textarea = ({ className, tag = 'textarea', ...props }) => (
  <FormControl {...props} tag={tag} className={classNames(className, cls('textarea'))} />
);

Textarea.propTypes = { tag: tagPropType };

export { Input, Select, Textarea };
export default FormControl;
