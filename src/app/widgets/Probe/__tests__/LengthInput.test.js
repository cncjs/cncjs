/* eslint-env jest */
import LengthInput from '../LengthInput';

jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/components/Tooltip', () => ({ Infotip: 'Infotip' }));

/**
 * @brief Creates an input whose state changes are applied together at the end of an event, as in React.
 * @param value - the value in mm
 * @return { input, type(text) }: type() enters a text, and the parent passes the new value on
 */
const createInput = (value) => {
  const updates = [];
  const input = new LengthInput({
    label: 'Length',
    units: 'mm',
    value,
    onChange: (nextValue) => {
      const nextProps = { ...input.props, value: nextValue };
      input.componentWillReceiveProps(nextProps);
      input.props = nextProps;
    }
  });
  input.setState = (update) => updates.push(update);

  const type = (text) => {
    input.handleChange({ target: { value: text } });
    updates.splice(0).forEach(update => {
      input.state = { ...input.state, ...(typeof update === 'function' ? update(input.state) : update) };
    });
    return input.state.text;
  };

  return { input, type };
};

test('keeps the text while the user types it', () => {
  const { input, type } = createInput(12);

  // The beginnings of 0.05 and -0.5 are zero as well
  ['0', '0.0', '0.05', '', '-0', '-0.5'].forEach(text => {
    expect(type(text)).toBe(text);
  });
  expect(input.props.value).toBe(-0.5);
});
