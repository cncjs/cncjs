/* eslint-env jest */

const originalNavigator = Object.getOwnPropertyDescriptor(global, 'navigator');
const config = JSON.stringify({ state: { workspace: { container: { primary: { show: false } } } } });

const loadStore = async () => {
  let store;
  jest.isolateModules(() => {
    store = require('..').default;
  });
  await new Promise(resolve => {
    setImmediate(resolve);
  });
  return store;
};

beforeEach(() => {
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: { userAgent: 'Mozilla/5.0 Electron/22.0.3' }
  });
  global.window = {};
  global.localStorage = {
    getItem: jest.fn().mockReturnValue(config),
    setItem: jest.fn()
  };
});

afterEach(async () => {
  // Allow the store's debounced migration persistence to finish before removing browser globals.
  await new Promise(resolve => {
    setTimeout(resolve, 120);
  });
  delete global.window;
  delete global.localStorage;
  if (originalNavigator) {
    Object.defineProperty(global, 'navigator', originalNavigator);
  } else {
    delete global.navigator;
  }
});

test('loads and saves browser settings when an Electron user agent has no Node access', async () => {
  const store = await loadStore();
  expect(store.get('workspace.container.primary.show')).toBe(false);

  await store.persist({});
  expect(localStorage.getItem).toHaveBeenCalledWith('cnc');
  const [[key, saved]] = localStorage.setItem.mock.calls;
  expect(key).toBe('cnc');
  expect(JSON.parse(saved).state.workspace.container.primary.show).toBe(false);
});

test('loads and saves desktop settings through Electron IPC', async () => {
  const invoke = jest.fn().mockResolvedValue(config);
  window.process = { type: 'renderer' };
  window.require = () => ({ ipcRenderer: { invoke } });
  const store = await loadStore();
  expect(store.get('workspace.container.primary.show')).toBe(false);

  await store.persist({});
  expect(invoke).toHaveBeenCalledWith('read-user-config');
  const [channel, saved] = invoke.mock.lastCall;
  expect(channel).toBe('write-user-config');
  expect(JSON.parse(saved).state.workspace.container.primary.show).toBe(false);
  expect(localStorage.getItem).not.toHaveBeenCalled();
  expect(localStorage.setItem).not.toHaveBeenCalled();
});

test('omits forked Axes from workspace lists without deleting their settings', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.15.0',
    state: {
      workspace: { container: {
        primary: { widgets: ['console', null, 'axes:copy'] },
        secondary: { widgets: ['axes', null, 'axes:other', 'console:copy'] }
      } },
      widgets: { 'axes:copy': { jog: { keypad: true } }, 'axes:other': { mdi: { enabled: false } } }
    }
  }));
  const store = await loadStore();
  expect(store.get('workspace.container.primary.widgets')).toEqual(['console']);
  expect(store.get('workspace.container.secondary.widgets')).toEqual(['axes', 'console:copy']);
  expect(store.get('widgets["axes:copy"].jog.keypad')).toBe(true);
  expect(store.get('widgets["axes:other"].mdi.enabled')).toBe(false);
});

test('provides Console defaults while leaving custom background theme-dependent', async () => {
  const store = await loadStore();
  expect(store.get('widgets.console')).toEqual({
    minimized: false,
    commandInput: { enabled: false },
    terminal: {
      cols: 256,
      rows: 15,
      appearance: {
        fontSize: 14,
        backgroundColor: null,
        textColor: null
      }
    }
  });
});

test('removes obsolete pre-1.15 Console colors without changing current settings', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.14.2',
    state: {
      widgets: {
        axes: {
          mdi: { disabled: true },
          positionColor: { machine: '#111111', work: '#222222' },
          appearance: { positionColor: { machine: '#333333' }, machinePositionColor: '#abcdef' }
        },
        'axes:copy': {
          mdi: { disabled: false },
          positionColor: { machine: '#123456' },
          appearance: { machinePosition: { color: '#445566', visible: true }, workPosition: { color: '#778899' } }
        },
        console: {
          terminalBackground: 'black',
          terminalTextColor: 'amber',
          terminalTextColors: { custom: 'cyan' },
          terminalCustomBackground: '#123456',
          terminalCursorColor: 'red',
          commandInput: true,
          fontSize: 16,
          terminalCols: 180,
          terminalRows: 20,
          appearance: { colorPreset: 'custom', custom: { backgroundColor: '#abcdef', textColor: '#123456' } }
        },
        'console:copy': { terminalBackground: 'white', terminalTextColor: 'cyan', fontSize: 18, commandInput: true },
        custom: { terminalBackground: 'keep' }
      }
    }
  }));

  const store = await loadStore();
  expect(store.get('widgets.axes.mdi')).toEqual({ enabled: false });
  expect(store.get('widgets["axes:copy"].mdi')).toEqual({ enabled: true });
  expect(store.get('widgets["console:copy"].commandInput')).toEqual({ enabled: true });
  expect(store.get('widgets.axes.appearance.machinePositionColor')).toBe('#abcdef');
  expect(store.get('widgets.axes.appearance.workPositionColor')).toBeNull();
  expect(store.get('widgets["axes:copy"].appearance.machinePosition.color')).toBe('#445566');
  expect(store.get('widgets["axes:copy"].appearance.machinePosition.visible')).toBe(true);
  expect(store.get('widgets["axes:copy"].appearance.workPositionColor', null)).toBeNull();
  expect(store.get('widgets.console')).toMatchObject({
    commandInput: { enabled: true },
    terminal: {
      cols: 180,
      rows: 20,
      appearance: { fontSize: 16, backgroundColor: '#abcdef', textColor: '#123456' }
    }
  });
  expect(store.get('widgets["console:copy"].terminal.appearance.backgroundColor', null)).toBeNull();
  expect(store.get('widgets["console:copy"].terminal.appearance.fontSize')).toBe(18);
  expect(store.get('widgets.custom.terminalBackground')).toBe('keep');

  await store.persist({});
  const [, saved] = localStorage.setItem.mock.lastCall;
  const { widgets } = JSON.parse(saved).state;
  expect(widgets.console).not.toHaveProperty('terminalBackground');
  expect(widgets.console).not.toHaveProperty('terminalTextColor');
  expect(widgets.console).not.toHaveProperty('terminalCursorColor');
  expect(widgets.console).not.toHaveProperty('fontSize');
  expect(widgets['console:copy'].terminalBackground).toBe('white');
  expect(widgets['console:copy'].terminalTextColor).toBe('cyan');

  localStorage.getItem.mockReturnValue(saved);
  const reloaded = await loadStore();
  expect(reloaded.get('widgets.console.terminalBackground')).toBeUndefined();
  expect(reloaded.get('widgets.axes.mdi.enabled')).toBe(false);
  expect(reloaded.get('widgets["axes:copy"].mdi.enabled')).toBe(true);
  expect(reloaded.get('widgets.console.commandInput.enabled')).toBe(true);
  expect(reloaded.get('widgets["console:copy"].commandInput.enabled')).toBe(true);
  expect(reloaded.get('widgets.console.terminal.appearance')).toEqual({
    fontSize: 16,
    backgroundColor: '#abcdef',
    textColor: '#123456'
  });
});

test('migrates forked terminal settings without overwriting new values', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.14.2',
    state: { widgets: {
      'console:copy': {
        terminalCols: 180,
        terminalRows: 20,
        appearance: { fontSize: 16, colorPreset: 'custom', custom: { backgroundColor: '#123456', textColor: '#abcdef' } },
        terminal: { cols: 200, appearance: { custom: { textColor: '#fedcba' } } }
      }
    } }
  }));

  const store = await loadStore();
  expect(store.get('widgets["console:copy"].terminal')).toEqual({
    cols: 200,
    rows: 20,
    appearance: { fontSize: 16, backgroundColor: '#123456', textColor: '#fedcba' }
  });
  expect(store.get('widgets["console:copy"].terminalCols')).toBeUndefined();
  expect(store.get('widgets["console:copy"].terminalRows')).toBeUndefined();
  expect(store.get('widgets["console:copy"].appearance')).toBeUndefined();
});

test('preserves explicit enabled MDI and migrates a disabled Console input', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.14.2',
    state: { widgets: { axes: { mdi: { disabled: true, enabled: true } }, console: { commandInput: false } } }
  }));

  const store = await loadStore();
  expect(store.get('widgets.axes.mdi')).toEqual({ enabled: true });
  expect(store.get('widgets.console.commandInput')).toEqual({ enabled: false });
});

test('keeps an existing appearance font size over the legacy value', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.14.2',
    state: { widgets: { console: { fontSize: 16, appearance: { fontSize: 20 } } } }
  }));

  const store = await loadStore();
  expect(store.get('widgets.console.terminal.appearance.fontSize')).toBe(20);
  expect(store.get('widgets.console.fontSize')).toBeUndefined();
});

test('does not run the 1.15 migration for a 1.15 workspace', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    version: '1.15.0',
    state: { widgets: { console: { terminalBackground: 'black' } } }
  }));

  const store = await loadStore();
  expect(store.get('widgets.console.terminalBackground')).toBe('black');
});

test('starts the Custom widget enabled when no setting was saved', async () => {
  const store = await loadStore();

  expect(store.get('widgets.custom.disabled')).toBe(false);
});

test('keeps a saved disabled setting for the Custom widget', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    state: { widgets: { custom: { disabled: true } } }
  }));

  const store = await loadStore();

  expect(store.get('widgets.custom.disabled')).toBe(true);
});
