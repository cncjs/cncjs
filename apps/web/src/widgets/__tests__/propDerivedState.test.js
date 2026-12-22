/* eslint-env jest */
// The widgets used to derive state from new props in UNSAFE_componentWillReceiveProps. These tests
// drive the replacement (componentDidUpdate / memoized derivation) by hand, in React's order:
// props are swapped first, then componentDidUpdate(prevProps, prevState) runs.
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ error: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock('app/lib/controller', () => ({ command: jest.fn(), on: jest.fn(), off: jest.fn(), port: '' }));
jest.mock('rc-slider', () => ({ __esModule: true, default: () => null }));

const ShuttleXpress = require('../Axes/Settings/ShuttleXpress').default;
const Dashboard = require('../Visualizer/Dashboard').default;
const Tool = require('../Tool/Tool').default;

// Minimal stand-in for React's update cycle on a bare class instance.
const harness = (Component, props) => {
  const instance = new Component(props);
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

describe('ShuttleXpress settings', () => {
  const props = { feedrateMin: 100, feedrateMax: 1000, hertz: 30, overshoot: 1.1 };

  test('local edits survive an update that does not change the props', () => {
    const { instance, update } = harness(ShuttleXpress, props);
    instance.state = { ...instance.state, hertz: 15 };
    update({ unrelated: true });
    expect(instance.state.hertz).toBe(15);
    expect(instance.setState).not.toHaveBeenCalled();
  });

  test('new props replace the local state', () => {
    const { instance, update } = harness(ShuttleXpress, props);
    instance.state = { ...instance.state, hertz: 15 };
    update({ hertz: 60, feedrateMax: 2000 });
    expect(instance.state).toEqual({ feedrateMin: 100, feedrateMax: 2000, hertz: 60, overshoot: 1.1 });
  });
});

describe('Visualizer Dashboard lines', () => {
  const gcode = content => ({ state: { gcode: { content, name: 'a.nc', ready: true, size: 1, sent: 0, total: 0 } } });

  test('derives the non-empty lines from the G-code content', () => {
    const { instance } = harness(Dashboard, gcode('G0 X1\n\n  \nG1 Y2\n'));
    instance.render();
    expect(instance.lines).toEqual(['G0 X1', 'G1 Y2']);
  });

  test('is memoized on the content and recomputed when it changes', () => {
    const { instance, update } = harness(Dashboard, gcode('G0 X1'));
    instance.render();
    const first = instance.lines;
    instance.render(); // StrictMode renders twice
    expect(instance.lines).toBe(first);
    update(gcode('G0 X1\nG0 X2'));
    instance.render();
    expect(instance.lines).toEqual(['G0 X1', 'G0 X2']);
  });

  test('handles a missing content', () => {
    const { instance } = harness(Dashboard, { state: { gcode: {} } });
    instance.render();
    expect(instance.lines).toEqual([]);
  });
});

describe('Tool custom probe commands', () => {
  const toolState = commands => ({ state: { toolConfig: { toolProbeCustomCommands: commands }, units: 'mm' }, actions: {} });

  test('follows the tool configuration when it changes', () => {
    const { instance, update } = harness(Tool, toolState('G38.2 Z-10'));
    update(toolState('G38.2 Z-20'));
    expect(instance.state.toolProbeCustomCommands).toBe('G38.2 Z-20');
  });

  test('ignores state-only updates (the user is typing)', () => {
    const { instance, update } = harness(Tool, toolState('G38.2 Z-10'));
    instance.state = { ...instance.state, toolProbeCustomCommands: 'edited' };
    instance.componentDidUpdate(instance.props, {});
    expect(instance.state.toolProbeCustomCommands).toBe('edited');
    update({});
    expect(instance.state.toolProbeCustomCommands).toBe('G38.2 Z-10');
  });
});
