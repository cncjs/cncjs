/* eslint-env jest */
const pubsub = require('pubsub-js');

jest.mock('app/lib/controller', () => {
  const EventEmitter = require('events');
  return Object.assign(new EventEmitter(), {
    connected: true,
    port: '',
    type: '',
    loadedControllers: ['Grbl'],
    baudrates: [],
    listPorts: jest.fn(),
    openPort: jest.fn(),
    closePort: jest.fn()
  });
});
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ debug: jest.fn(), error: jest.fn() }));
jest.mock('app/components/Notifications', () => ({ ToastNotification: 'ToastNotification' }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('../Connection', () => 'Connection');
jest.mock('../index.styl', () => ({}));
jest.mock('../../WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return Object.prototype.hasOwnProperty.call(mockConfig, key) ? mockConfig[key] : defaultValue;
  }

  set(key, value) {
    mockConfig[key] = value;
  }
});

const controller = require('app/lib/controller');
const ConnectionWidget = require('../index').default;

const port = '/dev/ttyFake';
let mockConfig;
let widget;

const mount = () => {
  widget = new ConnectionWidget({ widgetId: 'connection', onFork: jest.fn(), onRemove: jest.fn() });
  widget.setState = update => {
    const previous = widget.state;
    const changes = typeof update === 'function' ? update(previous, widget.props) : update;
    widget.state = { ...previous, ...changes };
    widget.componentDidUpdate(widget.props, previous);
  };
  widget.componentDidMount();
};

const reportConnectionStatus = (status) => {
  controller.connectionStatus = status;
  controller.emit('connection:status');
};

beforeEach(() => {
  jest.useFakeTimers();
  mockConfig = { port, baudrate: 115200, autoReconnect: true, 'controller.type': 'Grbl' };
  controller.connected = true;
  controller.connectionStatus = 'disconnected';
  controller.canAutoOpen = true;
  controller.on('disconnect', () => {
    controller.canAutoOpen = false;
  });
  controller.port = '';
  controller.type = '';
  controller.listPorts.mockReset();
  controller.openPort.mockReset();
  controller.closePort.mockReset().mockImplementation(() => {
    reportConnectionStatus('disconnected');
  });
});

afterEach(() => {
  if (widget) {
    widget.componentWillUnmount();
    widget = null;
  }
  controller.removeAllListeners();
  jest.clearAllTimers();
  jest.useRealTimers();
});

// The page-load auto open is not under test here
const connectThenLose = () => {
  mockConfig.autoReconnect = false;
  mount();
  controller.emit('serialport:list', [{ port }]);
  reportConnectionStatus('disconnected');
  controller.emit('serialport:close', { port, inuse: false, lost: true });
  controller.openPort.mockClear();
};

describe('reopen requested by the lost serial port banner', () => {
  test('opens the port with the widget settings', () => {
    connectThenLose();

    pubsub.publishSync('connection:open', { port });

    expect(controller.openPort).toHaveBeenCalledTimes(1);
    const [openedPort, options] = controller.openPort.mock.calls[0];
    expect(openedPort).toBe(port);
    expect(options).toMatchObject({ controllerType: 'Grbl', baudrate: 115200 });
  });

  test('reports a failed retry to the banner even when the widget is collapsed', () => {
    connectThenLose();
    widget.collapse();
    const callback = jest.fn();
    const error = new Error('Port unavailable');
    controller.openPort.mockImplementationOnce((target, options, acknowledge) => {
      acknowledge(error);
    });

    pubsub.publishSync('connection:open', { port, callback });

    expect(callback).toHaveBeenCalledWith(error);
  });

  test('reports a successful acknowledgement as null', () => {
    connectThenLose();
    const callback = jest.fn();
    pubsub.publishSync('connection:open', { port, callback });
    const [, , acknowledge] = controller.openPort.mock.calls[0];

    acknowledge(null);
    expect(callback).toHaveBeenCalledWith(null);
  });

  test('does not report an acknowledgement after a close invalidates the request', () => {
    connectThenLose();
    const callback = jest.fn();
    pubsub.publishSync('connection:open', { port, callback });
    const [, , acknowledge] = controller.openPort.mock.calls[0];
    controller.emit('serialport:close', { port, inuse: false, lost: false });

    acknowledge(new Error('Late failure'));

    expect(callback).not.toHaveBeenCalled();
  });

  test('goes through the widget open guards', () => {
    connectThenLose();

    const callback = jest.fn();
    pubsub.publishSync('connection:open', { port });
    pubsub.publishSync('connection:open', { port, callback });

    expect(controller.openPort).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ code: 'PORT_OPEN_BLOCKED' }));
  });

  test('stops listening when the widget unmounts', () => {
    connectThenLose();
    widget.componentWillUnmount();
    widget = null;

    pubsub.publishSync('connection:open', { port });

    expect(controller.openPort).not.toHaveBeenCalled();
  });
});
