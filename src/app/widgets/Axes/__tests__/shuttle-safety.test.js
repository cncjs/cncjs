/* eslint-env jest */
jest.mock('app/api', () => ({}));
jest.mock('app/components/Space', () => () => null);
jest.mock('app/components/Widget', () => () => null);
jest.mock('app/lib/combokeys', () => ({ on: jest.fn(), removeListener: jest.fn() }));
jest.mock('app/lib/controller', () => ({ connected: true, port: '', type: 'Grbl', settings: {}, state: {}, workflow: {}, command: jest.fn() }));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/widgets/WidgetConfig', () => jest.fn().mockImplementation(() => ({ get: (key, fallback) => fallback, set: jest.fn() })));
jest.mock('../Axes', () => () => null);
jest.mock('../KeypadOverlay', () => () => null);
jest.mock('../Settings', () => () => null);
jest.mock('../index.styl', () => ({}));

const controller = require('app/lib/controller');
const AxesWidget = require('../index').default;

const createWidget = () => {
  const widget = new AxesWidget({ widgetId: 'axes' });
  widget.setState = update => {
    const next = typeof update === 'function' ? update(widget.state) : update;
    widget.state = { ...widget.state, ...next };
  };
  return widget;
};

const mount = () => {
  const widget = createWidget();
  widget.state.port = '/mock';
  widget.state.controller.type = 'Grbl';
  widget.state.controller.state = { status: { activeState: 'Idle' } };
  widget.state.workflow.state = 'idle';
  widget.state.jog.axis = 'x';
  widget.actions.getJogDistance = () => 1;
  widget.addShuttleControlEvents();
  return widget;
};

test('controller events update Axes independently of Shuttle registration', () => {
  const widget = createWidget();
  widget.controllerEvents['serialport:open']({ port: '/mock' });
  expect(widget.state.port).toBe('/mock');
  widget.state.jog.keypad = true;
  widget.controllerEvents['workflow:state']('running');
  expect(widget.state.jog.keypad).toBe(false);
  expect(widget.state.workflow.state).toBe('running');
  widget.controllerEvents.disconnect();
  widget.controllerEvents['serialport:close']({});
  expect(widget.state.port).toBe('');
});

beforeEach(() => {
  controller.connected = true;
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test('blocks selection and shuttle movement when controller is not safe', () => {
  const widget = mount();
  widget.state.port = '';
  widget.shuttleControlEvents.SELECT_AXIS({}, { axis: 'y' });
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  jest.advanceTimersByTime(250);
  expect(widget.state.jog.axis).toBe('x');
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('flushes valid motion but drops queued motion when status becomes unsafe', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  jest.advanceTimersByTime(250);
  // G91, the move and G90 go as one request, so the server cannot refuse the G90 on its own
  expect(controller.command.mock.calls).toEqual([
    ['gcode', ['G91', 'G1 F500 X0.8333', 'G90']]
  ]);
  controller.command.mockClear();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.state.controller.state.status.activeState = 'Alarm';
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('zone zero clears pending motion even while unsafe', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.state.workflow.state = 'running';
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 0 });
  widget.state.workflow.state = 'idle';
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('transient unsafe status clears queued motion before recovery', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.state.controller.state.status.activeState = 'Alarm';
  widget.componentDidUpdate();
  widget.state.controller.state.status.activeState = 'Idle';
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('zone zero sends the existing absolute-mode command when safe', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 0 });
  jest.advanceTimersByTime(250);
  expect(controller.command.mock.calls).toEqual([['gcode', 'G90']]);
  widget.removeShuttleControlEvents();
});

test('socket disconnect clears queued motion even when the port remains set', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  controller.connected = false;
  widget.controllerEvents.disconnect();
  expect(widget.state.port).toBe('/mock');
  controller.connected = true;
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('disconnect and reconnect cannot send motion queued for the previous connection', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.controllerEvents['serialport:close']({});
  widget.controllerEvents['serialport:open']({ port: '/new' });
  widget.state.controller.type = 'Grbl';
  widget.state.controller.state = { status: { activeState: 'Idle' } };
  widget.state.workflow.state = 'idle';
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.removeShuttleControlEvents();
});

test('starting a job and unmounting each cancel queued motion', () => {
  const widget = mount();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.controllerEvents['workflow:state']('running');
  widget.state.workflow.state = 'idle';
  widget.state.jog.axis = 'x';
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
  widget.shuttleControlEvents.SHUTTLE({}, { zone: 1 });
  widget.removeShuttleControlEvents();
  jest.advanceTimersByTime(250);
  expect(controller.command).not.toHaveBeenCalled();
});
