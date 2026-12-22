/* eslint-env jest */
// Replacements for UNSAFE_componentWillReceiveProps: the widgets react to prop changes in
// componentDidUpdate(prevProps). The updates are driven by hand, in React's order: swap the
// props, then call componentDidUpdate(prevProps, prevState).
global.document = global.document || {
  createElement: () => ({ getContext: () => ({}) }),
  documentElement: { getAttribute: () => null },
};
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };

jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ error: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock('app/lib/controller', () => ({ command: jest.fn(), on: jest.fn(), off: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), port: '' }));
jest.mock('app/lib/combokeys', () => ({ on: jest.fn(), removeListener: jest.fn(), bind: jest.fn() }));
jest.mock('../WidgetConfig', () => {
  const values = new Map();
  return class WidgetConfig {
    static values = values;

    constructor(id) {
      this.id = id;
    }

    get(key, defaultValue) {
      const k = `${this.id}.${key}`;
      return values.has(k) ? values.get(k) : defaultValue;
    }

    set(key, value) {
      values.set(`${this.id}.${key}`, value);
    }
  };
});

const WidgetConfig = require('../WidgetConfig');
const { GrblWidgetView } = require('../Grbl');
const { MarlinWidgetView } = require('../Marlin');
const { SmoothieWidgetView } = require('../Smoothie');
const { TinyGWidgetView } = require('../TinyG');
const { LaserWidgetView } = require('../Laser');
const { SpindleWidgetView } = require('../Spindle');
const { AxesWidgetView } = require('../Axes');
const ProbeWidget = require('../Probe/ProbeWidget').default;
const ToolWidget = require('../Tool/ToolWidget').default;
const AutolevelWidget = require('../Autolevel/AutolevelWidget').default;
const { VisualizerWidget } = require('../Visualizer');

const harness = (Component, props) => {
  const instance = new Component({ widgetId: `w${Math.random()}`, ...props });
  instance.setState = jest.fn((update) => {
    const patch = typeof update === 'function' ? update(instance.state, instance.props) : update;
    instance.state = { ...instance.state, ...patch };
  });
  const update = (changes) => {
    const prevProps = instance.props;
    const prevState = instance.state;
    instance.props = { ...prevProps, ...changes };
    instance.componentDidUpdate(prevProps, prevState);
  };
  return { instance, update };
};

afterEach(() => WidgetConfig.values.clear());

describe.each([
  ['Grbl', GrblWidgetView],
  ['Marlin', MarlinWidgetView],
  ['Smoothie', SmoothieWidgetView],
  ['TinyG', TinyGWidgetView],
  ['Laser', LaserWidgetView],
  ['Spindle', SpindleWidgetView],
])('%s widget close reset', (name, View) => {
  test('resets to the initial state when the port closes', () => {
    const { instance, update } = harness(View, { machineIsOpen: true });
    instance.state = { ...instance.state, minimized: true, canClick: false };
    update({ machineIsOpen: false });
    expect(instance.setState).toHaveBeenCalledWith(instance.getInitialState());
  });

  test('keeps the state while the port stays open or when it opens', () => {
    const { instance, update } = harness(View, { machineIsOpen: true });
    update({ machineIsOpen: true, other: 1 });
    expect(instance.setState).not.toHaveBeenCalled();

    const closed = harness(View, { machineIsOpen: false });
    closed.update({ machineIsOpen: true });
    expect(closed.instance.setState).not.toHaveBeenCalled();
  });

  test('does not reset on a state-only update', () => {
    const { instance } = harness(View, { machineIsOpen: false });
    instance.componentDidUpdate(instance.props, instance.state);
    expect(instance.setState).not.toHaveBeenCalled();
  });
});

describe('Axes widget', () => {
  const position = { x: '1.000', y: '2.000', z: '3.000' };
  const props = {
    port: '/dev/ttyUSB0',
    controllerType: 'Grbl',
    workflowState: 'idle',
    machinePosition: null,
    workPosition: null,
    reportedUnits: null
  };
  const setup = () => {
    const h = harness(AxesWidgetView, props);
    h.instance.fetchMDICommands = jest.fn();
    return h;
  };

  test('port close resets the state but keeps the loaded MDI commands', () => {
    const { instance, update } = setup();
    instance.state = { ...instance.state, mdi: { ...instance.state.mdi, commands: [{ id: 1 }] }, jog: { ...instance.state.jog, keypad: true } };
    update({ port: '' });
    expect(instance.state.mdi.commands).toEqual([{ id: 1 }]);
    expect(instance.state.jog.keypad).toBe(instance.getInitialState(instance.props).jog.keypad);
  });

  test('a running workflow disables keypad jogging and clears the jog axis', () => {
    const { instance, update } = setup();
    instance.state = { ...instance.state, jog: { ...instance.state.jog, axis: 'x', keypad: true } };
    update({ workflowState: 'running' });
    expect(instance.state.jog.axis).toBe('');
    expect(instance.state.jog.keypad).toBe(false);
  });

  test('leaving the running workflow keeps the jog settings', () => {
    const { instance, update } = setup();
    update({ workflowState: 'running' });
    instance.state = { ...instance.state, jog: { ...instance.state.jog, axis: 'y', keypad: true } };
    update({ workflowState: 'idle' });
    expect(instance.state.jog.axis).toBe('y');
    expect(instance.state.jog.keypad).toBe(true);
  });

  test('new positions and reported units update the displayed state', () => {
    const { instance, update } = setup();
    update({ machinePosition: position, workPosition: position, reportedUnits: 'in' });
    expect(instance.state.units).toBe('in');
  });

  test('persists the config after an update, but skips the pass that resets the port state', () => {
    const { instance, update } = setup();
    const set = jest.spyOn(instance.config, 'set');
    update({ port: '' });
    expect(set).not.toHaveBeenCalled();
    update({ workflowState: 'paused' });
    expect(set).toHaveBeenCalledWith('minimized', instance.state.minimized);
  });

  test('an unchanged props object triggers no prop handling', () => {
    const { instance } = setup();
    instance.componentDidUpdate(instance.props, instance.state);
    expect(instance.setState).not.toHaveBeenCalled();
  });
});

describe.each([
  ['Probe', ProbeWidget, () => ({ port: '/dev/x', machineUnits: 'mm' }), 'probeCommand'],
  ['Tool', ToolWidget, () => ({ port: '/dev/x', machineUnits: 'mm' }), 'minimized'],
])('%s widget units change', (name, Widget, makeProps, savedKey) => {
  test('switches units without saving the config, then saves again on the next update', () => {
    const { instance, update } = harness(Widget, makeProps());
    instance.state = { ...instance.state, units: 'mm' };
    const set = jest.spyOn(instance.config, 'set');

    update({ machineUnits: 'in' });
    expect(instance.state.units).toBe('in');
    expect(instance.unitsDidChange).toBe(true);
    expect(set).not.toHaveBeenCalled();

    // The state change from the units switch is not persisted either
    instance.componentDidUpdate(instance.props, { ...instance.state, units: 'mm' });
    expect(instance.unitsDidChange).toBe(false);
    expect(set).toHaveBeenCalledWith('minimized', instance.state.minimized);

    set.mockClear();
    instance.componentDidUpdate(instance.props, instance.state);
    expect(set).toHaveBeenCalled();
    expect(set.mock.calls.map(([key]) => key)).toContain(name === 'Probe' ? savedKey : 'minimized');
  });

  test('does nothing when the reported units already match', () => {
    const { instance, update } = harness(Widget, makeProps());
    instance.state = { ...instance.state, units: 'mm' };
    update({ machineUnits: 'mm' });
    expect(instance.unitsDidChange).toBe(false);
  });
});

describe('Probe widget port close', () => {
  test('resets to the initial state', () => {
    const { instance, update } = harness(ProbeWidget, { port: '/dev/x', machineUnits: 'mm' });
    update({ port: '' });
    expect(instance.setState).toHaveBeenCalledWith(instance.getInitialState(instance.props));
  });
});

describe('Autolevel widget', () => {
  test('switches units without saving, then saves on the next update', () => {
    const { instance, update } = harness(AutolevelWidget, { port: '/dev/x', machineUnits: 'mm' });
    instance.state = { ...instance.state, units: 'mm' };
    const set = jest.spyOn(instance.config, 'set');
    update({ machineUnits: 'in' });
    expect(instance.state.units).toBe('in');
    expect(instance.unitsDidChange).toBe(true);
    expect(set).not.toHaveBeenCalled();
    instance.componentDidUpdate(instance.props, instance.state);
    expect(instance.unitsDidChange).toBe(false);
    expect(set).toHaveBeenCalledWith('scanPattern', instance.state.scanPattern);
    expect(set).not.toHaveBeenCalledWith('stepX', expect.anything());
  });

  test('resets to the initial state when the port closes', () => {
    const { instance, update } = harness(AutolevelWidget, { port: '/dev/x', machineUnits: 'mm' });
    update({ port: '' });
    expect(instance.setState).toHaveBeenCalledWith(instance.getInitialState(instance.props));
  });
});

describe('Visualizer widget', () => {
  const setup = (props = {}) => {
    const h = harness(VisualizerWidget, { port: '/dev/x', sender: null, ...props });
    h.instance.actions.unloadGCode = jest.fn();
    h.instance.visualizer = { hideProbeVisualization: jest.fn() };
    return h;
  };

  test('port close hides the probe visualization, unloads the G-code and resets', () => {
    const { instance, update } = setup();
    update({ port: '' });
    expect(instance.visualizer.hideProbeVisualization).toHaveBeenCalledTimes(1);
    expect(instance.actions.unloadGCode).toHaveBeenCalledTimes(1);
    expect(instance.setState).toHaveBeenCalledTimes(1);
  });

  test('a new sender status is merged into the G-code and notification state', () => {
    const { instance, update } = setup();
    update({ sender: { name: 'a.nc', total: 10, sent: 3, received: 2, startTime: 0, finishTime: 0, elapsedTime: 0, remainingTime: 0, hold: false, holdReason: null } });
    expect(instance.setState).toHaveBeenCalled();
    expect(instance.actions.unloadGCode).not.toHaveBeenCalled();
  });

  test('an unchanged sender and port do nothing', () => {
    const { instance, update } = setup();
    update({ other: 1 });
    expect(instance.setState).not.toHaveBeenCalled();
  });
});
