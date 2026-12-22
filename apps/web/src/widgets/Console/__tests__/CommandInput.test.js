/* eslint-env jest */
import CommandInput from '../CommandInput';

// Runs in Jest's node environment: the component is constructed and its handlers are called directly, no DOM
jest.mock('../index.styl', () => ({}));

const make = (onSend) => {
  const component = new CommandInput({ onSend });
  // Not mounted: apply state updates synchronously
  component.setState = (update) => {
    component.state = { ...component.state, ...update };
  };
  return component;
};

const submit = (component) => {
  const event = { preventDefault: jest.fn() };
  component.handleSubmit(event);
  return event;
};

describe('CommandInput', () => {
  test('sends the trimmed command and clears the field', () => {
    const onSend = jest.fn();
    const component = make(onSend);
    component.handleChange({ target: { value: '  G0 X10  ' } });

    const event = submit(component);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledWith('G0 X10');
    expect(component.state.value).toBe('');
  });

  test('sends nothing for an empty or blank field', () => {
    const onSend = jest.fn();
    const component = make(onSend);

    submit(component);
    component.handleChange({ target: { value: '   ' } });
    submit(component);

    expect(onSend).not.toHaveBeenCalled();
    expect(component.state.value).toBe('   ');
  });

  test('recalls the sent commands with up and down and restores the draft', () => {
    const component = make(jest.fn());
    ['G0 X1', 'G0 X2'].forEach(command => {
      component.handleChange({ target: { value: command } });
      submit(component);
    });
    component.handleChange({ target: { value: 'G0' } });

    const key = (name) => component.handleKeyDown({ key: name, preventDefault: jest.fn() });
    key('ArrowUp');
    expect(component.state.value).toBe('G0 X2');
    key('ArrowUp');
    expect(component.state.value).toBe('G0 X1');
    key('ArrowUp'); // oldest entry: stays
    expect(component.state.value).toBe('G0 X1');
    key('ArrowDown');
    expect(component.state.value).toBe('G0 X2');
    key('ArrowDown');
    expect(component.state.value).toBe('G0');
  });

  test('up does nothing without history, down does nothing without recalling', () => {
    const component = make(jest.fn());
    component.handleChange({ target: { value: 'abc' } });
    const event = { key: 'ArrowUp', preventDefault: jest.fn() };
    component.handleKeyDown(event);
    component.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn() });

    expect(event.preventDefault).toHaveBeenCalled();
    expect(component.state.value).toBe('abc');
  });

  test('typing after a recall leaves the history', () => {
    const component = make(jest.fn());
    component.handleChange({ target: { value: 'G0 X1' } });
    submit(component);
    component.handleKeyDown({ key: 'ArrowUp', preventDefault: jest.fn() });
    component.handleChange({ target: { value: 'G0 X1 Y2' } });
    component.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn() });

    expect(component.state.value).toBe('G0 X1 Y2');
  });
});
