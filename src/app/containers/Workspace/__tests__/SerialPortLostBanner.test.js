/* eslint-env jest */
import React from 'react';
import ReactShallowRenderer from 'react-dom/lib/ReactShallowRenderer';
import SerialPortLostBanner from '../SerialPortLostBanner';

jest.mock('app/lib/i18n', () => ({
  _: (text, options) => text.replace(/{{-?\s*(\w+)}}/g, (match, key) => options[key]),
}));
jest.mock('app/components/Buttons', () => ({ Button: 'button' }));
jest.mock('../index.styl', () => ({ serialPortLostBanner: 'banner', bannerActions: 'actions' }));

const render = (props) => {
  const allProps = {
    port: '/dev/ttyUSB0',
    onReconnect: jest.fn(),
    onDismiss: jest.fn(),
    ...props,
  };
  const renderer = ReactShallowRenderer.createRenderer();
  renderer.render(<SerialPortLostBanner {...allProps} />);
  return renderer.getRenderOutput();
};

const [message, actions] = [0, 1];
const children = (element) => React.Children.toArray(element.props.children);

describe('SerialPortLostBanner', () => {
  it('names the lost port and asks to check the machine', () => {
    const output = render();
    const alert = children(output)[message];

    expect(alert.props.role).toBe('alert');
    expect(children(alert).join('')).toBe('The connection to /dev/ttyUSB0 was lost. Check the machine before reconnecting.');
  });

  it('announces a failed retry without removing the machine check', () => {
    const errorMessage = 'Error opening serial port \'/dev/ttyUSB0\'';
    const alert = children(render({ errorMessage }))[message];

    expect(alert.props.role).toBe('alert');
    expect(children(alert).join('')).toBe(
      `The connection to /dev/ttyUSB0 was lost. Check the machine before reconnecting. ${errorMessage}`
    );
  });

  it('calls onReconnect and onDismiss from its buttons', () => {
    const onReconnect = jest.fn();
    const onDismiss = jest.fn();
    const [reconnect, dismiss] = children(children(render({ onReconnect, onDismiss }))[actions]);

    expect(reconnect.props.children).toBe('Reconnect');
    reconnect.props.onClick();
    expect(onReconnect).toHaveBeenCalledTimes(1);

    expect(dismiss.props['aria-label']).toBe('Close');
    dismiss.props.onClick();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
