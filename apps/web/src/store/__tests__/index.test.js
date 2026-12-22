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

afterEach(() => {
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
  const readUserConfig = jest.fn().mockResolvedValue(config);
  const writeUserConfig = jest.fn().mockResolvedValue(undefined);
  window.cncjsDesktop = { readUserConfig, writeUserConfig };
  const store = await loadStore();
  expect(store.get('workspace.container.primary.show')).toBe(false);

  await store.persist({});
  expect(readUserConfig).toHaveBeenCalled();
  const [saved] = writeUserConfig.mock.lastCall;
  expect(JSON.parse(saved).state.workspace.container.primary.show).toBe(false);
  expect(localStorage.getItem).not.toHaveBeenCalled();
  expect(localStorage.setItem).not.toHaveBeenCalled();
});

test('preserves legacy Console backgrounds on load and persists the named colors', async () => {
  localStorage.getItem.mockReturnValue(JSON.stringify({
    state: {
      widgets: {
        console: { terminalBackground: 'light', terminalCursorColor: 'red' },
        'console:copy': { terminalBackground: 'dark', terminalCursorColor: 'cyan' }
      }
    }
  }));

  const store = await loadStore();
  expect(store.get('widgets.console.terminalBackground')).toBe('white');
  expect(store.get('widgets["console:copy"].terminalBackground')).toBe('black');

  await store.persist({});
  const [, saved] = localStorage.setItem.mock.lastCall;
  const { widgets } = JSON.parse(saved).state;
  expect(widgets.console.terminalBackground).toBe('white');
  expect(widgets['console:copy'].terminalBackground).toBe('black');
  expect(widgets.console).not.toHaveProperty('terminalCursorColor');
  expect(widgets['console:copy']).not.toHaveProperty('terminalCursorColor');
});
