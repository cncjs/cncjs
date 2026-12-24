/* eslint-env jest */
import controller from 'app/lib/controller';
import ProbeWidget from '../index';

const mockConfig = {};

jest.mock('app/lib/controller', () => ({
  port: '/dev/ttyUSB0',
  type: 'Grbl',
  state: {},
  workflow: { state: 'idle' },
  command: jest.fn(),
  addListener: jest.fn(),
  removeListener: jest.fn()
}));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('../Probe', () => 'Probe');
jest.mock('../ProbeDialog', () => 'ProbeDialog');
jest.mock('../RunProbe', () => 'RunProbe');
jest.mock('../Wizard', () => 'Wizard');
jest.mock('../index.styl', () => ({}));
jest.mock('../../WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return mockConfig[key] ?? defaultValue;
  }

  set(key, value) {
    mockConfig[key] = value;
  }
});

const createWidget = (config) => {
  Object.keys(mockConfig).forEach(key => delete mockConfig[key]);
  Object.assign(mockConfig, {
    probeCommand: 'G38.2',
    probeDepth: 10,
    probeFeedrate: 20,
    touchPlateHeight: 12,
    retractionDistance: 4,
    ...config
  });
  const widget = new ProbeWidget({ widgetId: 'probe', onFork: jest.fn(), onRemove: jest.fn(), sortable: {} });
  widget.setState = (update) => {
    const changes = typeof update === 'function' ? update(widget.state, widget.props) : update;
    widget.state = { ...widget.state, ...changes };
    widget.componentDidUpdate();
  };
  return widget;
};

const setGrblState = (widget, status) => {
  widget.controllerEvents['controller:state']('Grbl', { status, parserstate: { modal: { units: 'G21', wcs: 'G54' } } });
};

test('starts in the manual mode', () => {
  expect(createWidget().state.mode).toBe('manual');
});

test('replaces saved negative values by the direction switch, with the same G-code', () => {
  const widget = createWidget({ probeDepth: -10, touchPlateHeight: -12, retractionDistance: -4 });

  expect(widget.state).toMatchObject({
    isDirectionReversed: true, probeDepth: 10, touchPlateHeight: 12, retractionDistance: 4
  });
  expect(mockConfig).toMatchObject({ isDirectionReversed: true, probeDepth: 10, touchPlateHeight: 12, retractionDistance: 4 });
  const lines = widget.actions.populateProbeCommands();
  expect(lines).toContain('G38.2 Z10 F20');
  expect(lines).toContain('G10 L20 P1 Z-12');
  expect(lines).toContain('G0 Z-4');

  // Only once: a second widget reads the converted values
  expect(new ProbeWidget(widget.props).state).toMatchObject({ isDirectionReversed: true, probeDepth: 10 });
});

test('opens the dialog for a run, and blocks a second one until the server reports the end', () => {
  const widget = createWidget();
  setGrblState(widget, { activeState: 'Idle' });
  expect(widget.canClick()).toBe(true);

  widget.actions.runProbeCommands(['G91']);
  const [command, request] = controller.command.mock.calls[0];
  expect([command, request]).toEqual(['probe:run', { operation: 'manual', lines: ['G91'] }]);
  expect(widget.state.dialogRequest).toBe(request);
  expect(widget.canClick()).toBe(false);

  widget.controllerEvents['probe:state']({ status: 'stopping', request });
  expect(widget.canClick()).toBe(false);

  widget.controllerEvents['probe:state']({ status: 'succeeded', request });
  expect(widget.canClick()).toBe(true);
  // The dialog stays open with the result
  expect(widget.state.dialogRequest).toBe(request);
  widget.actions.closeProbeDialog();
  expect(widget.state.dialogRequest).toBeNull();
});

test('shows why the server has refused a run', () => {
  const widget = createWidget();
  controller.command.mockClear();
  widget.actions.openProbeDialog({ operation: 'z' });
  expect(widget.state.run).toEqual({ status: 'idle' });

  widget.actions.runProbeRequest(widget.state.dialogRequest);
  const [, , callback] = controller.command.mock.calls[0];
  callback({ message: 'The spindle is on. Stop it before probing.' });

  expect(widget.state.run).toMatchObject({ status: 'failed', message: 'The spindle is on. Stop it before probing.' });
});

test('keeps the state from the server when the callback of a stopped run arrives after it', () => {
  const widget = createWidget();
  controller.command.mockClear();
  widget.actions.runProbeRequest({ operation: 'z' });
  const [, , callback] = controller.command.mock.calls[0];

  widget.controllerEvents['probe:state']({ status: 'stopped', message: 'Grbl was reset.' });
  callback({ message: 'Grbl was reset.' });

  expect(widget.state.run.status).toBe('stopped');
});

test.each(['failed', 'stopped'])('forgets a %s run once the user has dismissed its message', (status) => {
  const widget = createWidget();
  const message = 'Grbl was reset.';

  widget.actions.openProbeDialog({ operation: 'z' });
  widget.controllerEvents['probe:state']({ status, message });
  widget.actions.closeProbeDialog();
  expect(widget.renderRun()).toBeNull();

  // A run of another client has no dialog here, so the widget shows the message
  widget.controllerEvents['probe:state']({ status, message });
  expect(widget.renderRun()).not.toBeNull();
  widget.actions.dismissRun();
  expect(widget.renderRun()).toBeNull();
});

test('does not forget a run that is going on', () => {
  const widget = createWidget();

  widget.controllerEvents['probe:state']({ status: 'running', request: { operation: 'z' } });
  widget.actions.dismissRun();

  expect(widget.state.run.status).toBe('running');
});

test('a run from another client blocks this one, and its details can be shown', () => {
  const widget = createWidget();
  setGrblState(widget, { activeState: 'Idle' });
  const request = { operation: 'z' };

  widget.controllerEvents['probe:state']({ status: 'running', request });
  expect(widget.state.dialogRequest).toBeNull();
  expect(widget.canClick()).toBe(false);

  widget.actions.openRunDialog();
  expect(widget.state.dialogRequest).toBe(request);
});

test('a connection closed during a run ends the run', () => {
  const widget = createWidget();
  widget.actions.runProbeCommands(['G91']);

  widget.controllerEvents['serialport:close']({});

  expect(widget.state.run.status).toBe('failed');
});

test('reads the probe input from the Grbl status', () => {
  const widget = createWidget();
  setGrblState(widget, { activeState: 'Idle', pinState: 'PZ' });
  expect(widget.getIsProbeActive()).toBe(true);
  setGrblState(widget, { activeState: 'Idle', pinState: '' });
  expect(widget.getIsProbeActive()).toBe(false);
  widget.controllerEvents['controller:state']('Marlin', {});
  expect(widget.getIsProbeActive()).toBe(null);
});
