/* eslint-env jest */
import React from 'react';
import ReactShallowRenderer from 'react-dom/lib/ReactShallowRenderer';
import pubsub from 'pubsub-js';
import controller from 'app/lib/controller';
import Workspace from '../Workspace';
import ServerConnectionBanner from '../ServerConnectionBanner';
import SerialPortLostBanner from '../SerialPortLostBanner';

jest.mock('react-router-dom', () => ({ withRouter: (Component) => Component }));
jest.mock('app/lib/controller', () => {
  const EventEmitter = require('events');
  return Object.assign(new EventEmitter(), { connected: true, workflow: {} });
});
jest.mock('app/store', () => ({ get: jest.fn(), set: jest.fn() }));
jest.mock('app/api', () => ({}));
jest.mock('app/lib/i18n', () => ({ _: (text) => text }));
jest.mock('app/lib/log', () => ({}));
jest.mock('app/components/Buttons', () => ({ Button: 'button', ButtonGroup: 'div', ButtonToolbar: 'div' }));
jest.mock('../WidgetManager', () => ({ getInactiveWidgets: () => [] }));
jest.mock('../DefaultWidgets', () => 'default-widgets');
jest.mock('../PrimaryWidgets', () => 'primary-widgets');
jest.mock('../SecondaryWidgets', () => 'secondary-widgets');
jest.mock('../modals/FeederPaused', () => 'feeder-paused');
jest.mock('../modals/FeederWait', () => 'feeder-wait');
jest.mock('../index.styl', () => ({}));

const PORT = '/dev/ttyUSB0';

const banners = (renderer) => React.Children.toArray(renderer.getRenderOutput().props.children)
  .filter((child) => [ServerConnectionBanner, SerialPortLostBanner].includes(child.type));

describe('Workspace lost serial port banner', () => {
  let renderer;
  let workspace;

  beforeEach(() => {
    // Keep the test on connection state/rendering, without DOM resize or widget setup.
    jest.spyOn(Workspace.prototype, 'componentDidMount').mockImplementation(() => {});
    jest.spyOn(Workspace.prototype, 'componentDidUpdate').mockImplementation(() => {});
    jest.spyOn(Workspace.prototype, 'componentWillUnmount').mockImplementation(() => {});
    controller.connected = true;
    renderer = ReactShallowRenderer.createRenderer();
    renderer.render(<Workspace />);
    workspace = renderer.getMountedInstance();
    workspace.addControllerEvents();
    controller.emit('connect');
    controller.emit('serialport:open', { port: PORT, inuse: true });
  });

  afterEach(() => {
    workspace.removeControllerEvents();
    renderer.unmount();
    jest.restoreAllMocks();
  });

  it('shows the banner with the port when the port is lost', () => {
    expect(banners(renderer)).toEqual([]);

    controller.emit('serialport:close', { port: PORT, inuse: false, lost: true });

    const [banner] = banners(renderer);
    expect(banner.type).toBe(SerialPortLostBanner);
    expect(banner.props.port).toBe(PORT);
  });

  it('shows no banner when the port was closed on request', () => {
    controller.emit('serialport:close', { port: PORT, inuse: false });
    expect(banners(renderer)).toEqual([]);

    controller.emit('serialport:close', { port: PORT, inuse: false, lost: false });
    expect(banners(renderer)).toEqual([]);
  });

  it('hides the banner when the port is opened again', () => {
    controller.emit('serialport:close', { port: PORT, inuse: false, lost: true });
    controller.emit('serialport:open', { port: PORT, inuse: true });

    expect(banners(renderer)).toEqual([]);
  });

  it('hides the banner when dismissed', () => {
    controller.emit('serialport:close', { port: PORT, inuse: false, lost: true });
    banners(renderer)[0].props.onDismiss();

    expect(banners(renderer)).toEqual([]);
  });

  it('asks the Connection widget to reopen the lost port on Reconnect', () => {
    const publish = jest.spyOn(pubsub, 'publish').mockImplementation(() => true);
    controller.emit('serialport:close', { port: PORT, inuse: false, lost: true });

    banners(renderer)[0].props.onReconnect();

    expect(publish).toHaveBeenCalledWith('connection:open', {
      port: PORT,
      callback: expect.any(Function)
    });

    const [, request] = publish.mock.calls[0];
    request.callback(null);
    const blocked = new Error('Busy');
    blocked.code = 'PORT_OPEN_BLOCKED';
    request.callback(blocked);
    expect(banners(renderer)[0].props.errorMessage).toBe('');

    request.callback(new Error('Port unavailable'));
    expect(banners(renderer)[0].props.errorMessage).toBe('Error opening serial port \'{{- port}}\'');

    banners(renderer)[0].props.onReconnect();
    expect(banners(renderer)[0].props.errorMessage).toBe('');
  });

  it('shows only the server banner while the server is disconnected', () => {
    controller.emit('serialport:close', { port: PORT, inuse: false, lost: true });

    controller.connected = false;
    controller.emit('disconnect');
    expect(banners(renderer).map((child) => child.type)).toEqual([ServerConnectionBanner]);

    controller.connected = true;
    controller.emit('connect');
    expect(banners(renderer).map((child) => child.type)).toEqual([SerialPortLostBanner]);
  });
});
