/* eslint-env jest */
const mockExpose = jest.fn();
const mockInvoke = jest.fn();
jest.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mockExpose },
  ipcRenderer: { invoke: mockInvoke },
}), { virtual: true });

test('exposes only readUserConfig and writeUserConfig as window.cncjsDesktop', () => {
  require('../preload');
  expect(mockExpose).toHaveBeenCalledTimes(1);
  const [name, api] = mockExpose.mock.calls[0];
  expect(name).toBe('cncjsDesktop');
  expect(Object.keys(api).sort()).toEqual(['readUserConfig', 'writeUserConfig']);
  expect(Object.isFrozen(api)).toBe(true);

  api.readUserConfig();
  expect(mockInvoke).toHaveBeenLastCalledWith('read-user-config');
  api.writeUserConfig('{}');
  expect(mockInvoke).toHaveBeenLastCalledWith('write-user-config', '{}');
});
