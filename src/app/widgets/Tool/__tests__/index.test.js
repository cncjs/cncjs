/* eslint-env jest */
import api from 'app/api';
import ToolWidget from '../index';

jest.mock('app/api', () => ({ getToolConfig: jest.fn(), setToolConfig: jest.fn() }));
jest.mock('app/lib/controller', () => ({
  port: '',
  type: '',
  state: {},
  settings: {},
  workflow: { state: 'idle' },
  addListener: jest.fn(),
  removeListener: jest.fn()
}));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ error: jest.fn() }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('../Tool', () => 'Tool');
jest.mock('../index.styl', () => ({}));
jest.mock('../../WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return defaultValue;
  }

  set() {}
});

const TOOL_CONFIG = {
  toolChangePolicy: 4,
  toolChangeX: 25.4,
  toolChangeY: 50.8,
  toolChangeZ: -5,
  toolProbeX: 1,
  toolProbeY: 2,
  toolProbeZ: -20,
  toolProbeCustomCommands: 'G91 G38.2 Z-10 F50\nG10 L20 P1 Z[touch_plate_height]',
  toolProbeCommand: 'G38.2',
  toolProbeDistance: 50,
  toolProbeFeedrate: 100,
  touchPlateHeight: 25.4
};

/**
 * @brief Creates a Tool widget whose state updates run componentDidUpdate(), like React does.
 * @return the widget, with the tool configuration loaded from the server
 */
const createLoadedWidget = async () => {
  api.getToolConfig.mockResolvedValue({ body: TOOL_CONFIG });
  api.setToolConfig.mockResolvedValue({});

  const widget = new ToolWidget({ widgetId: 'tool', onRemove: jest.fn(), sortable: {} });
  widget.setState = (update) => {
    const prevState = widget.state;
    const changes = typeof update === 'function' ? update(prevState, widget.props) : update;
    widget.state = { ...prevState, ...changes };
    widget.componentDidUpdate(widget.props, prevState);
  };
  await widget.loadToolConfig();
  return widget;
};

const createGrblState = (units) => ({
  status: { mpos: { x: '0', y: '0', z: '0' }, wpos: { x: '0', y: '0', z: '0' } },
  parserstate: { modal: { units } }
});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test('controller state updates keep the custom tool probe commands', async () => {
  const widget = await createLoadedWidget();

  widget.controllerEvents['controller:state']('Grbl', createGrblState('G21'));
  widget.controllerEvents['controller:state']('Grbl', createGrblState('G21'));
  jest.runAllTimers();

  expect(widget.state.toolConfig.toolProbeCustomCommands).toBe(TOOL_CONFIG.toolProbeCustomCommands);
  expect(api.setToolConfig).not.toHaveBeenCalled();
});

test('a change of units converts the displayed values and saves nothing', async () => {
  const widget = await createLoadedWidget();

  widget.controllerEvents['controller:state']('Grbl', createGrblState('G20'));
  jest.runAllTimers();

  expect(widget.state.toolConfig).toMatchObject({
    toolChangeX: '1.0000',
    toolChangeY: '2.0000',
    touchPlateHeight: 1,
    toolProbeCustomCommands: TOOL_CONFIG.toolProbeCustomCommands
  });
  expect(api.setToolConfig).not.toHaveBeenCalled();
});

test('edited custom tool probe commands are saved and survive a controller state update', async () => {
  const widget = await createLoadedWidget();

  widget.actions.setToolProbeCustomCommands('G38.2 Z-5 F25');
  widget.controllerEvents['controller:state']('Grbl', createGrblState('G21'));
  jest.runAllTimers();

  expect(widget.state.toolConfig.toolProbeCustomCommands).toBe('G38.2 Z-5 F25');
  expect(api.setToolConfig).toHaveBeenCalledTimes(1);
  expect(api.setToolConfig.mock.calls[0][0].toolProbeCustomCommands).toBe('G38.2 Z-5 F25');
});
