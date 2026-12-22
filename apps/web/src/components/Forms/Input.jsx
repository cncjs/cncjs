import cx from 'classnames';
import PropTypes from 'prop-types';
import React, { Component } from 'react';

class Input extends Component {
    static propTypes = {
      componentClass: PropTypes.oneOfType([
        PropTypes.func,
        PropTypes.string
      ]),
      innerRef: PropTypes.oneOfType([
        PropTypes.func,
        PropTypes.object,
        PropTypes.string
      ]),
      type: PropTypes.string
    };

    static defaultProps = {
      componentClass: 'input',
      type: 'text'
    };

    get value() {
      if (!this.ref) {
        return null;
      }

      return typeof this.ref.value === 'string' ? this.ref.value : null;
    }

    getRef = (ref) => {
      const { innerRef } = this.props;
      if (typeof innerRef === 'function') {
        innerRef(ref);
      } else if (innerRef && typeof innerRef === 'object') {
        innerRef.current = ref;
      }
      this.ref = ref;
    };

    focus = () => {
      if (this.ref) {
        this.ref.focus();
      }
    };

    render() {
      const {
        componentClass: Component,
        innerRef, // eslint-disable-line no-unused-vars
        className,
        ...props
      } = this.props;

      return (
        <Component {...props} ref={this.getRef} className={cx(className, 'form-control')} />
      );
    }
}

export default Input;
