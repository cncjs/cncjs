/* eslint-env jest */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Form, Input } from '..';

const required = (value) => (value ? null : <span className="err">required</span>);

const render = (props = {}) => {
  let form = null;
  let renderer;
  act(() => {
    renderer = TestRenderer.create(
      <Form ref={(c) => { form = c; }} {...props}>
        <Input name="title" value="" validations={[required]} />
      </Form>
    );
  });
  return { renderer, getForm: () => form };
};

describe('Validation', () => {
  it('registers controls and renders an input per control', () => {
    const { renderer } = render();
    expect(renderer.root.findAllByType('input')).toHaveLength(1);
  });

  it('hides the error until the control is changed and blurred', () => {
    const { renderer, getForm } = render();
    expect(renderer.root.findAllByProps({ className: 'err' })).toHaveLength(0);
    expect(getForm().errors).toHaveLength(1);

    act(() => { getForm().validate(); });
    expect(renderer.root.findAllByProps({ className: 'err' })).toHaveLength(1);
  });

  it('reports errors to validate() callbacks and onValidate', () => {
    const onValidate = jest.fn();
    const { getForm } = render({ onValidate });
    const callback = jest.fn();
    act(() => { getForm().validate(callback); });
    expect(callback).toHaveBeenCalledWith([expect.objectContaining({ name: 'title' })]);
    expect(onValidate).toHaveBeenCalled();
  });

  it('collects the values and clears the error once the value is valid', () => {
    const { renderer, getForm } = render();
    const input = renderer.root.findByType('input');
    act(() => { input.props.onChange({ target: { value: 'abc', checked: false } }); });
    expect(getForm().getValues()).toEqual({ title: 'abc' });
    expect(getForm().errors).toHaveLength(0);
  });
});
