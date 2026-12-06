/* eslint-env jest */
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

const { Children } = require('react');
const controller = require('app/lib/controller');
const ConnectionWidget = require('../index').default;

const Connection = jest.requireActual('../Connection').default;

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

const reportOpen = () => {
  reportConnectionStatus('connected');
  controller.emit('serialport:open', { port, controllerType: 'Grbl', baudrate: 115200 });
};

const reportClose = () => {
  reportConnectionStatus('disconnected');
  controller.emit('serialport:close', { port, inuse: false });
};

test.each([
  ['restoring', true],
  ['connected', false],
])('Close button in %s has disabled=%s', (connectionStatus, disabled) => {
  const view = new Connection({
    state: { connectionStatus, connection: {}, ports: [], baudrates: [] },
    actions: {}
  });
  const findCloseButton = (children) => {
    for (const child of Children.toArray(children)) {
      if (child.type === 'button' && Children.toArray(child.props.children).includes('Close')) {
        return child;
      }
      const match = findCloseButton(child.props?.children);
      if (match) {
        return match;
      }
    }
    return null;
  };

  expect(findCloseButton(view.render())?.props.disabled).toBe(disabled);
});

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

test('preserves one-time startup auto-connect when the saved port appears', () => {
  mount();
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  controller.emit('serialport:list', [{ port: '/dev/ttyOther' }]);
  expect(controller.openPort).not.toHaveBeenCalled();

  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).toHaveBeenCalledWith(
    port,
    expect.objectContaining({ controllerType: 'Grbl', baudrate: 115200 }),
    expect.any(Function)
  );
  controller.openPort.mock.calls[0][2](null);
  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('can enable startup auto-connect before refreshing the list', () => {
  mockConfig.autoReconnect = false;
  mount();
  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).not.toHaveBeenCalled();

  widget.actions.toggleAutoReconnect({ target: { checked: true } });
  widget.actions.handleRefreshPorts();
  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('a real serial close refreshes the list without reopening a manually opened port', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  reportOpen();
  controller.openPort.mock.calls[0][2](null);
  expect(widget.state.connectionStatus).toBe('connected');

  controller.listPorts.mockClear();
  reportClose();
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(widget.state.connecting).toBe(false);
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  controller.emit('serialport:list', [{ port }]);
  jest.advanceTimersByTime(15000);
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('a real serial close invalidates an outstanding open acknowledgement', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  const callback = controller.openPort.mock.calls[0][2];
  reportOpen();
  reportClose();
  controller.emit('serialport:error', { port });
  callback(new Error('late failure'));
  controller.emit('serialport:list', [{ port }]);
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(widget.state.connecting).toBe(false);
  expect(widget.state.alertMessage).toBe('');
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('manual close prevents reopening and ignores a late open acknowledgement', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  const openCallback = controller.openPort.mock.calls[0][2];
  reportOpen();

  widget.actions.handleClosePort();
  const closeCallback = controller.closePort.mock.calls[0][1];
  controller.emit('serialport:list', [{ port }]);
  reportClose();
  openCallback(new Error('late failure'));
  closeCallback(null);
  controller.emit('serialport:list', [{ port }]);
  expect(controller.closePort).toHaveBeenCalledWith(port, expect.any(Function));
  expect(controller.openPort).toHaveBeenCalledTimes(1);
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(widget.state.connecting).toBe(false);
  expect(widget.state.alertMessage).toBe('');
});

test('a failed reconnect attachment closes the UI without reopening the serial port', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  reportOpen();
  controller.openPort.mock.calls[0][2](null);

  reportConnectionStatus('restoring');
  controller.connected = false;
  controller.emit('disconnect');
  expect(widget.state.connectionStatus).toBe('restoring');
  controller.connected = true;
  controller.emit('connect');
  controller.listPorts.mockClear();
  reportClose();
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  controller.emit('serialport:list', [{ port }]);
  jest.advanceTimersByTime(15000);
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('remount after failed attachment leaves a listed port closed until manual Open', () => {
  mount();
  controller.emit('serialport:list', [{ port }]);
  reportOpen();
  controller.openPort.mock.calls[0][2](null);
  controller.connected = false;
  reportConnectionStatus('restoring');
  controller.emit('disconnect');
  controller.connected = true;
  controller.emit('connect');
  reportClose();

  widget.componentWillUnmount();
  controller.openPort.mockClear();
  mount();
  controller.emit('serialport:list', [{ port, inuse: false }]);
  expect(controller.openPort).not.toHaveBeenCalled();

  widget.actions.handleOpenPort();
  expect(controller.openPort).toHaveBeenCalledTimes(1);
  expect(controller.openPort).toHaveBeenCalledWith(port, expect.any(Object), expect.any(Function));
});

test('remount after successful attachment shows the subscribed port without opening it', () => {
  mount();
  controller.emit('disconnect');
  controller.emit('connect');
  controller.port = port;
  reportOpen();
  widget.componentWillUnmount();

  mount();
  controller.emit('serialport:list', [{ port, inuse: true }]);
  expect(widget.state.port).toBe(port);
  expect(widget.state.connectionStatus).toBe('connected');
  expect(controller.openPort).not.toHaveBeenCalled();
});

test('remount does not auto-open an already attached port after manual Open', () => {
  mockConfig.autoReconnect = false;
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  controller.port = port;
  reportOpen();
  controller.openPort.mock.calls[0][2](null);
  widget.actions.toggleAutoReconnect({ target: { checked: true } });

  widget.componentWillUnmount();
  mount();
  controller.emit('serialport:list', [{ port, inuse: true }]);

  expect(widget.state.connectionStatus).toBe('connected');
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('remount with saved B and connected A keeps A selected for Close', () => {
  const savedPort = '/dev/ttyB';
  mockConfig.port = savedPort;
  controller.port = port;
  controller.connectionStatus = 'connected';
  controller.canAutoOpen = false;
  mount();
  controller.emit('serialport:list', [{ port, inuse: true }, { port: savedPort }]);

  expect(widget.state.connectionStatus).toBe('connected');
  expect(widget.state.port).toBe(port);
  widget.actions.handleClosePort();
  expect(controller.closePort.mock.calls.map(([target]) => target)).toEqual([port]);
  expect(controller.openPort).not.toHaveBeenCalled();
});

test('offline remount stays in recovery after the Open report until attach succeeds', () => {
  controller.port = port;
  controller.connectionStatus = 'connected';
  mount();
  controller.connected = false;
  reportConnectionStatus('restoring');
  controller.emit('disconnect');
  expect(widget.state.connectionStatus).toBe('restoring');

  widget.componentWillUnmount();
  mount();
  expect(widget.state.connectionStatus).toBe('restoring');

  controller.connected = true;
  controller.emit('connect');
  controller.emit('serialport:open', { port, controllerType: 'Grbl', baudrate: 115200 });
  widget.actions.handleOpenPort();
  expect(controller.openPort).not.toHaveBeenCalled();
  expect(widget.state.connectionStatus).toBe('restoring');

  reportConnectionStatus('connected');
  expect(widget.state.connectionStatus).toBe('connected');
});

test('Close during offline recovery targets the retained port and clears the recovery display', () => {
  controller.connected = false;
  controller.connectionStatus = 'restoring';
  controller.port = port;
  mount();

  widget.actions.handleClosePort();
  expect(controller.closePort).toHaveBeenCalledWith(port, expect.any(Function));
  expect(widget.state.connectionStatus).toBe('disconnected');
});

test('a late Open report after canceling recovery does not reopen the widget on remount', () => {
  controller.connectionStatus = 'restoring';
  controller.port = port;
  mount();
  widget.actions.handleClosePort();
  widget.componentWillUnmount();

  mount();
  controller.emit('serialport:open', { port, controllerType: 'Grbl', baudrate: 115200 });
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(controller.openPort).not.toHaveBeenCalled();
});

test('an open error is shown immediately while its acknowledgement is pending', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  controller.emit('serialport:error', { port });
  expect(widget.state.connecting).toBe(false);
  expect(widget.state.alertMessage).toBe('Error opening serial port \'{{- port}}\'');
});

test('a socket disconnect releases a pending manual open without queuing another', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  const callback = controller.openPort.mock.calls[0][2];
  controller.connected = false;
  controller.emit('disconnect');
  expect(widget.state.connecting).toBe(false);
  widget.actions.handleOpenPort();
  controller.emit('serialport:error', { port });
  callback(new Error('late failure'));
  expect(controller.openPort).toHaveBeenCalledTimes(1);
  expect(widget.state.alertMessage).toBe('');
});

test('a socket reconnect does not start auto-connect when no serial port was open', () => {
  mount();
  controller.listPorts.mockClear();
  controller.connected = false;
  controller.emit('disconnect');
  controller.connected = true;
  controller.emit('connect');
  expect(controller.listPorts).not.toHaveBeenCalled();
  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).not.toHaveBeenCalled();
});

test('offline remount lists ports once on reconnect without opening a port', () => {
  mount();
  controller.connected = false;
  controller.emit('disconnect');
  widget.componentWillUnmount();
  controller.listPorts.mockClear();
  mount();
  expect(controller.listPorts).not.toHaveBeenCalled();

  controller.connected = true;
  controller.emit('connect');
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  controller.emit('serialport:list', [{ port }]);
  expect(widget.state.ports).toEqual([{ port }]);
  expect(controller.openPort).not.toHaveBeenCalled();
});

test('initial connection after an offline mount performs startup auto-connect', () => {
  controller.connected = false;
  mount();
  expect(controller.listPorts).not.toHaveBeenCalled();

  controller.connected = true;
  controller.emit('connect');
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  controller.emit('serialport:list', [{ port }]);
  expect(controller.openPort).toHaveBeenCalledWith(
    port,
    expect.objectContaining({ controllerType: 'Grbl', baudrate: 115200 }),
    expect.any(Function)
  );
});

test('a manual open waits for a pending close to settle', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  reportOpen();
  controller.openPort.mock.calls[0][2](null);
  widget.actions.handleClosePort();
  widget.actions.handleClosePort();
  expect(controller.closePort).toHaveBeenCalledTimes(1);
  const closeCallback = controller.closePort.mock.calls[0][1];

  widget.actions.handleOpenPort();
  expect(controller.openPort).toHaveBeenCalledTimes(1);
  controller.listPorts.mockClear();
  closeCallback(null);
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  widget.actions.handleOpenPort();
  expect(controller.openPort).toHaveBeenCalledTimes(2);
});

test('a serial open replay during a pending manual close does not reconnect the UI', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  reportOpen();
  controller.openPort.mock.calls[0][2](null);

  controller.listPorts.mockClear();
  widget.actions.handleClosePort();
  const closeCallback = controller.closePort.mock.calls[0][1];
  controller.emit('serialport:open', { port, controllerType: 'Grbl', baudrate: 115200 });
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(widget.state.connecting).toBe(false);

  reportClose();
  closeCallback(null);
  expect(widget.state.connectionStatus).toBe('disconnected');
  expect(controller.listPorts).toHaveBeenCalledTimes(1);
  expect(controller.openPort).toHaveBeenCalledTimes(1);
});

test('unmount ignores pending open and close acknowledgements', () => {
  mount();
  widget.actions.onChangePortOption({ value: port });
  widget.actions.handleOpenPort();
  const openCallback = controller.openPort.mock.calls[0][2];
  reportOpen();
  widget.actions.handleClosePort();
  const closeCallback = controller.closePort.mock.calls[0][1];
  const instance = widget;
  instance.componentWillUnmount();
  widget = null;

  controller.listPorts.mockClear();
  openCallback(new Error('late failure'));
  closeCallback(null);
  expect(instance.state.alertMessage).toBe('');
  expect(controller.listPorts).not.toHaveBeenCalled();
});
