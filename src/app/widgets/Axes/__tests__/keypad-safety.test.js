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

const mount = (id, enabled = false) => {
  const widget = new AxesWidget({ widgetId: id });
  widget.state.jog.keypad = enabled;
  widget.setState = update => {
    const next = typeof update === 'function' ? update(widget.state) : update;
    widget.state = { ...widget.state, ...next };
  };
  widget.fetchMDICommands = jest.fn();
  widget.addControllerEvents = jest.fn();
  widget.addShuttleControlEvents = jest.fn();
  widget.removeControllerEvents = jest.fn();
  widget.removeShuttleControlEvents = jest.fn();
  widget.componentDidMount();
  return widget;
};

const event = () => ({ preventDefault: jest.fn(), stopPropagation: jest.fn() });
const ready = widget => {
  widget.state.port = '/mock';
  widget.state.controller.type = 'Grbl';
  widget.state.controller.state = { status: { activeState: 'Idle' } };
  widget.state.workflow.state = 'idle';
  widget.actions.getJogDistance = () => 1;
};

test('blocks keypad jogging while collapsed and resumes it when expanded', () => {
  const widget = mount('axes', true);
  ready(widget);
  widget.collapse();
  widget.shuttleControlEvents.JOG(event(), { axis: 'x' });
  expect(controller.command).not.toHaveBeenCalled();
  widget.expand();
  widget.shuttleControlEvents.JOG(event(), { axis: 'x' });
  // G91, the move and G90 go as one request, so the server cannot refuse the G90 on its own
  expect(controller.command.mock.calls).toEqual([['gcode', ['G91', 'G0 X1', 'G90']]]);
  widget.componentWillUnmount();
});

test('blocks keypad jogging without a port, while running, or in alarm', () => {
  const widget = mount('axes', true);
  ready(widget);
  widget.state.port = '';
  widget.shuttleControlEvents.JOG(event(), { axis: 'x' });
  widget.state.port = '/mock';
  widget.state.workflow.state = 'running';
  widget.shuttleControlEvents.JOG(event(), { axis: 'x' });
  widget.state.workflow.state = 'idle';
  widget.state.controller.state.status.activeState = 'Alarm';
  widget.shuttleControlEvents.JOG(event(), { axis: 'x' });
  expect(controller.command).not.toHaveBeenCalled();
  widget.componentWillUnmount();
});
