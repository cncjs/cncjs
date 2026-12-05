/* eslint-env jest */
jest.mock('app/lib/controller', () => {
  const Controller = require('../Controller').default;
  return new Controller({ connect: jest.fn() });
});
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/combokeys', () => ({}));
jest.mock('app/lib/portal', () => jest.fn());
jest.mock('app/api', () => ({}));
jest.mock('app/config/settings', () => ({ productName: 'CNCjs', version: 'test' }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('app/widgets/WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return defaultValue;
  }
});
jest.mock('app/widgets/Grbl/Grbl', () => 'Grbl');
jest.mock('app/widgets/Grbl/Controller', () => 'GrblController');
jest.mock('app/widgets/Grbl/index.styl', () => ({}));
jest.mock('app/widgets/Axes/Axes', () => 'Axes');
jest.mock('app/widgets/Axes/KeypadOverlay', () => 'KeypadOverlay');
jest.mock('app/widgets/Axes/Settings', () => 'AxesSettings');
jest.mock('app/widgets/Axes/ShuttleControl', () => 'ShuttleControl');
jest.mock('app/widgets/Axes/index.styl', () => ({}));
jest.mock('app/widgets/Console/Console', () => 'Console');
jest.mock('app/widgets/Console/Settings', () => 'ConsoleSettings');
jest.mock('app/widgets/Console/index.styl', () => ({}));

const controller = require('app/lib/controller');
const GrblWidget = require('app/widgets/Grbl').default;
const AxesWidget = require('app/widgets/Axes').default;
const ConsoleWidget = require('app/widgets/Console').default;

const mount = (Widget, widgetId) => {
  const widget = new Widget({ widgetId, onFork: jest.fn(), onRemove: jest.fn() });
  widget.setState = update => {
    const changes = typeof update === 'function' ? update(widget.state, widget.props) : update;
    widget.state = { ...widget.state, ...changes };
  };
  widget.addControllerEvents();
  return widget;
};

test('a server close resets machine controls, positions and terminal', () => {
  const handlers = {};
  const socket = {
    on: (event, listener) => {
      (handlers[event] = handlers[event] || []).push(listener);
    },
    emit: jest.fn(),
    destroy: jest.fn()
  };
  const fire = (event, ...args) => (handlers[event] || []).forEach(listener => listener(...args));
  controller.io = { connect: () => socket };
  controller.connect();
  const grbl = mount(GrblWidget, 'grbl');
  const axes = mount(AxesWidget, 'axes');
  const consoleWidget = mount(ConsoleWidget, 'console');
  const close = jest.fn();
  controller.addListener('serialport:close', close);

  fire('serialport:open', { port: '/dev/test', controllerType: 'Grbl', baudrate: 115200 });
  fire('controller:settings', 'Grbl', { settings: { $13: 0 } });
  fire('controller:state', 'Grbl', {
    status: { mpos: { x: 42 }, wpos: { x: 21 } },
    parserstate: { modal: { units: 'G21' } }
  });
  fire('workflow:state', 'running');
  axes.state.mdi.commands = ['G0 X1'];
  consoleWidget.terminal = { clear: jest.fn() };
  expect(axes.state.machinePosition.x).toBe(42);
  expect(grbl.state.port).toBe('/dev/test');
  expect(consoleWidget.state.port).toBe('/dev/test');

  fire('serialport:close', { port: '/dev/test', inuse: false });

  expect(close).toHaveBeenCalledWith({ port: '/dev/test', inuse: false });
  expect(grbl.state.port).toBe('');
  expect(grbl.state.controller.state).toEqual({});
  expect(axes.state.port).toBe('');
  expect(axes.state.machinePosition.x).toBe('0.000');
  expect(axes.state.workflow.state).toBe('idle');
  expect(axes.state.mdi.commands).toEqual(['G0 X1']);
  expect(consoleWidget.state.port).toBe('');
  expect(consoleWidget.terminal.clear).toHaveBeenCalledTimes(1);

  [grbl, axes, consoleWidget].forEach(widget => widget.removeControllerEvents());
  controller.removeListener('serialport:close', close);
  controller.disconnect();
});

test('failed subscription recovery resets machine controls, positions and terminal', () => {
  const handlers = {};
  const socket = {
    connected: true,
    on: (event, listener) => {
      (handlers[event] = handlers[event] || []).push(listener);
    },
    emit: jest.fn(),
    destroy: jest.fn()
  };
  const fire = (event, ...args) => (handlers[event] || []).forEach(listener => listener(...args));
  controller.io = { connect: () => socket };
  controller.connect();
  const grbl = mount(GrblWidget, 'grbl');
  const axes = mount(AxesWidget, 'axes');
  const consoleWidget = mount(ConsoleWidget, 'console');
  consoleWidget.terminal = { clear: jest.fn(), writeln: jest.fn() };

  fire('serialport:open', { port: '/dev/test', controllerType: 'Grbl', baudrate: 115200 });
  fire('controller:settings', 'Grbl', { settings: { $13: 0 } });
  fire('controller:state', 'Grbl', {
    status: { mpos: { x: 42 }, wpos: { x: 21 } },
    parserstate: { modal: { units: 'G21' } }
  });
  fire('workflow:state', 'running');
  socket.connected = false;
  fire('disconnect', 'transport close');
  socket.connected = true;
  fire('connect');
  expect(consoleWidget.terminal.clear).not.toHaveBeenCalled();
  socket.emit.mock.calls.find(([event]) => event === 'attach')[2](new Error('missing port'));

  expect(grbl.state.port).toBe('');
  expect(grbl.state.controller.state).toEqual({});
  expect(axes.state.port).toBe('');
  expect(axes.state.machinePosition.x).toBe('0.000');
  expect(axes.state.workflow.state).toBe('idle');
  expect(consoleWidget.state.port).toBe('');
  expect(consoleWidget.terminal.clear).toHaveBeenCalledTimes(1);

  [grbl, axes, consoleWidget].forEach(widget => widget.removeControllerEvents());
  controller.disconnect();
});
