/* eslint react/no-multi-comp: 0 */ // the wrapper replaces a multi-component library and keeps its module layout
import PropTypes from 'prop-types';
import React, { Component, PureComponent, createContext } from 'react';

// Local replacement for `@trendmicro/react-validation`: a <Form> that keeps track of the validations
// of the <Input>, <Select> and <Textarea> controls inside of it.
//
//   <Form ref={c => (this.form = c)} onValidate={(errors) => {}}>
//     <Input name="title" value={title} validations={[required]} />
//   </Form>
//
// A validation is `(value, props, components) => error`; a truthy error is shown next to the
// control once it has been changed and blurred. `form.validate(callback)` marks every control as
// changed and blurred and reports `callback(errors)` (or `callback()` when there are none).

const noop = () => {};

const ensureArray = (value) => {
  if (value === undefined || value === null) {
    return [];
  }
  return [].concat(value);
};

const shallowEqualObjects = (a, b) => {
  if (a === b) {
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => a[key] === b[key]);
};

const shallowEqualArrays = (a, b) => a === b || (a.length === b.length && a.every((item, index) => item === b[index]));

const ValidationContext = createContext(null);

class Form extends PureComponent {
  static propTypes = {
    onValidate: PropTypes.func
  };

  state = {
    components: []
  };

  get errors() {
    return this.state.components.filter((c) => !!c.props.error).map((c) => c.props);
  }

  getValues() {
    return this.state.components.reduce((values, c) => {
      const { type, name, value, checked } = c.props;

      if ((type === 'radio' || type === 'checkbox') && !checked) {
        values[name] = values[name] || '';
        return values;
      }

      if (!Object.prototype.hasOwnProperty.call(values, name)) {
        values[name] = value;
      } else {
        values[name] = ('' + values[name]) ? ensureArray(values[name]).concat(value) : value;
      }

      return values;
    }, {});
  }

  register = (component) => {
    if (!(component && component.props)) {
      return;
    }
    const hasCheckedProperty = component.props.type === 'radio' || component.props.type === 'checkbox';

    this.setState((state) => ({
      components: [
        ...state.components,
        {
          component,
          props: {
            ...component.props,
            value: component.props.value || '',
            ...(hasCheckedProperty ? { checked: !!component.props.checked } : {})
          }
        }
      ]
    }), () => {
      this.invalidate();
    });
  };

  unregister = (component) => {
    this.setState((state) => ({
      components: state.components.filter((c) => c.component !== component)
    }), () => {
      this.invalidate();
    });
  };

  setProps = (component, props) => {
    this.setState((state) => ({
      components: state.components.map((c) => {
        if (c.component === component) {
          return { ...c, props: { ...c.props, ...props } };
        }
        // Uncheck the other radio buttons of the same group
        if (c.props.type === 'radio' && c.component.props.name === component.props.name) {
          return { ...c, props: { ...c.props, checked: false } };
        }
        return c;
      })
    }), () => {
      this.invalidate();
    });
  };

  getProps = (component) => {
    const found = this.state.components.find((c) => c.component === component);
    return found ? found.props : null;
  };

  invalidate = (callback = noop) => {
    const done = (typeof callback === 'function') ? callback : noop;
    const errors = [];

    this.setState((state) => {
      // Group the props by control name so that validations can look at sibling controls
      const grouped = state.components.reduce((acc, c) => {
        const name = c.props.name;
        acc[name] = acc[name] || [];
        acc[name].push(c.props);
        return acc;
      }, {});

      return {
        components: state.components.map((c) => {
          let error = null;
          const validations = ensureArray(c.props.validations);
          for (const validation of validations) {
            error = validation(c.props.value, c.props, grouped);
            if (error) {
              errors.push({ ...c.props, error });
              break;
            }
          }
          return { ...c, props: { ...c.props, error } };
        })
      };
    }, () => {
      if (typeof this.props.onValidate === 'function') {
        this.props.onValidate(errors.length > 0 ? errors : undefined);
      }
      if (errors.length > 0) {
        done(errors);
      } else {
        done();
      }
    });
  };

  validate = (name = '', callback = noop) => {
    let fieldName = name;
    let done = callback;
    if (typeof name === 'function') {
      done = name;
      fieldName = '';
    }

    this.setState((state) => ({
      components: state.components.map((c) => {
        if (!fieldName || fieldName === c.props.name) {
          return { ...c, props: { ...c.props, blurred: true, changed: true } };
        }
        return c;
      })
    }), () => {
      this.invalidate(done);
    });
  };

  render() {
    const { onValidate, ...props } = this.props; // eslint-disable-line no-unused-vars

    // A new value on every render, so that the controls re-render with the form state
    const value = {
      register: this.register,
      unregister: this.unregister,
      setProps: this.setProps,
      getProps: this.getProps
    };

    return (
      <ValidationContext.Provider value={value}>
        <form {...props} />
      </ValidationContext.Provider>
    );
  }
}

const createFormControl = (Control) => {
  class FormControl extends Component {
    static displayName = `FormControl(${Control.displayName || Control.name})`;

    static contextType = ValidationContext;

    static propTypes = {
      validations: PropTypes.arrayOf(PropTypes.func),
      onChange: PropTypes.func,
      onBlur: PropTypes.func
    };

    static defaultProps = {
      validations: []
    };

    get checked() {
      const props = this.context.getProps(this);
      return !!(props && props.checked);
    }

    get value() {
      const props = this.context.getProps(this);
      return (props && props.value) || '';
    }

    // The DOM node that wraps the rendered control
    get element() {
      return this.elementRef.current;
    }

    elementRef = React.createRef();

    get blurred() {
      const props = this.context.getProps(this);
      return !!(props && props.blurred);
    }

    get changed() {
      const props = this.context.getProps(this);
      return !!(props && props.changed);
    }

    get error() {
      const props = this.context.getProps(this);
      return props ? props.error : undefined;
    }

    handleChange = (event) => {
      if (this.props.onChange) {
        this.props.onChange(event);
      }
      this.context.setProps(this, {
        checked: event.target.checked,
        value: event.target.value,
        changed: true
      });
    };

    handleBlur = (event) => {
      if (this.props.onBlur) {
        this.props.onBlur(event);
      }
      this.context.setProps(this, {
        value: event.target.value,
        blurred: true
      });
    };

    componentDidMount() {
      this.context.register(this);
    }

    componentDidUpdate(prevProps) {
      const { validations: prevValidations, ...prevOthers } = prevProps;
      const { validations, ...others } = this.props;

      if (!shallowEqualObjects(prevOthers, others) || !shallowEqualArrays(prevValidations, validations)) {
        this.context.setProps(this, this.props);
      }
    }

    componentWillUnmount() {
      this.context.unregister(this);
    }

    render() {
      const stored = this.context.getProps(this);
      if (!stored) {
        return null;
      }

      const { validations, ...props } = stored; // eslint-disable-line no-unused-vars

      return (
        <Control
          {...props}
          ref={this.elementRef}
          onChange={this.handleChange}
          onBlur={this.handleBlur}
        />
      );
    }
  }

  return FormControl;
};

const createControl = (tag) => {
  const Control = React.forwardRef(({ error, blurred, changed, ...props }, ref) => (
    <div ref={ref}>
      {React.createElement(tag, props)}
      {blurred && changed && error}
    </div>
  ));

  Control.displayName = tag;
  Control.propTypes = {
    error: PropTypes.oneOfType([PropTypes.node, PropTypes.string]),
    blurred: PropTypes.bool,
    changed: PropTypes.bool
  };

  return createFormControl(Control);
};

const Input = createControl('input');
const Select = createControl('select');
const Textarea = createControl('textarea');

export { Form, Input, Select, Textarea };
