/* eslint-env jest */
jest.mock('app/lib/controller', () => ({
  context: { xmin: 0, xmax: 0, ymin: 0, ymax: 0, zmin: 0, zmax: 0 },
  command: jest.fn(),
  addListener: jest.fn(),
  removeListener: jest.fn()
}));
jest.mock('app/lib/machine', () => ({
  __esModule: true,
  default: { select: () => ({ subscribe: () => () => {} }) }
}));
jest.mock('app/api', () => ({ macros: {} }));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('app/lib/log', () => ({ error: jest.fn(), debug: jest.fn() }));
jest.mock('app/components/Space', () => 'Space');
jest.mock('app/components/Widget', () => 'Widget');
jest.mock('../Macro', () => 'Macro');
jest.mock('../AddMacro', () => 'AddMacro');
jest.mock('../EditMacro', () => 'EditMacro');
jest.mock('../RunMacro', () => 'RunMacro');
jest.mock('../index.styl', () => ({}));
jest.mock('../../WidgetConfig', () => class WidgetConfig {
  get(key, defaultValue) {
    return defaultValue;
  }
});

const controller = require('app/lib/controller');
const MacroWidget = require('../index').default;

describe('macro commands', () => {
  const widget = new MacroWidget({ widgetId: 'macro', onFork: jest.fn(), onRemove: jest.fn(), sortable: {} });

  beforeEach(() => controller.command.mockClear());

  test('macro:run passes the client context (the server fills in positions and modal state)', () => {
    widget.actions.runMacro('abc', { name: 'm' });
    expect(controller.command).toHaveBeenCalledTimes(1);
    const [name, id, context] = controller.command.mock.calls[0];
    expect([name, id]).toEqual(['macro:run', 'abc']);
    expect(context).toBe(controller.context);
    expect(context).toEqual({ xmin: 0, xmax: 0, ymin: 0, ymax: 0, zmin: 0, zmax: 0 });
  });

  test('widget state no longer holds machine state', () => {
    expect(Object.keys(widget.state).sort()).toEqual(['isFullscreen', 'macros', 'minimized', 'modal']);
  });
});
