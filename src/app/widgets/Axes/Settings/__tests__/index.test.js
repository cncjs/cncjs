/* eslint-env jest */
jest.mock('app/api', () => ({ mdi: { fetch: jest.fn(), bulkUpdate: jest.fn() } }));
jest.mock('app/components/Buttons', () => ({}));
jest.mock('app/components/Modal', () => () => null);
jest.mock('app/components/Navs', () => ({}));
jest.mock('app/lib/i18n', () => ({}));
jest.mock('../General', () => () => null);
jest.mock('../Appearance', () => () => null);
jest.mock('../ShuttleXpress', () => () => null);
jest.mock('../MDI/CreateRecord', () => () => null);
jest.mock('../MDI/UpdateRecord', () => () => null);
jest.mock('../MDI/TableRecords', () => () => null);

const api = require('app/api');
const Settings = require('..').default;
const MDI = require('../MDI').default;

const record = { id: 'one', name: 'First', command: 'A' };

const openSettings = async (status = 'loaded', records = [record]) => {
  const config = { get: (key, fallback) => fallback, set: jest.fn(), replace: jest.fn() };
  const settings = new Settings({ config });
  const mdi = new MDI({});
  mdi.setState = (update, callback) => {
    const next = typeof update === 'function' ? update(mdi.state) : update;
    mdi.state = { ...mdi.state, ...next };
    if (callback) {
      callback();
    }
  };
  settings.node = {
    mdi,
    general: { value: {} },
    appearance: { state: { machinePositionColor: { dark: '#123456', light: null }, workPositionColor: { dark: null, light: null } } },
    shuttleXpress: { state: {} }
  };
  api.mdi.bulkUpdate.mockClear().mockResolvedValue({});
  if (status === 'pending') {
    api.mdi.fetch.mockReturnValueOnce(new Promise(() => {}));
  } else if (status === 'failed') {
    api.mdi.fetch.mockRejectedValueOnce(new Error('Unavailable'));
  } else {
    api.mdi.fetch.mockResolvedValueOnce({ body: { records } });
  }
  mdi.componentDidMount();
  await new Promise(resolve => {
    setImmediate(resolve);
  });
  return settings;
};

test.each(['pending', 'failed', 'loaded'])('saves colors without replacing MDI commands when fetch is %s', async status => {
  const settings = await openSettings(status);
  settings.save();
  expect(settings.config.set).toHaveBeenCalledWith('appearance.machinePositionColor', { dark: '#123456', light: null });
  expect(api.mdi.bulkUpdate).not.toHaveBeenCalled();
});

test('does not submit reverted edits', async () => {
  const settings = await openSettings();
  settings.node.mdi.action.updateRecord(record.id, { name: 'Changed' });
  settings.node.mdi.action.updateRecord(record.id, { name: record.name });
  settings.save();
  expect(api.mdi.bulkUpdate).not.toHaveBeenCalled();
});

test('saves edits and command order', async () => {
  const second = { id: 'two', name: 'Second', command: 'B' };
  const settings = await openSettings('loaded', [record, second]);
  settings.node.mdi.action.updateRecord(record.id, { command: 'C' });
  settings.node.mdi.action.moveRecord(1, 0);
  settings.save();
  expect(api.mdi.bulkUpdate).toHaveBeenCalledWith({ records: [second, { ...record, command: 'C' }] });
});

test('allows adding the first command after loading an empty list', async () => {
  const settings = await openSettings('loaded', []);
  settings.node.mdi.action.createRecord({ name: 'First', command: 'A' });
  settings.save();
  expect(api.mdi.bulkUpdate).toHaveBeenCalledWith({ records: [{ ...record, id: expect.any(String) }] });
});

test('allows intentionally removing the last command', async () => {
  const settings = await openSettings();
  settings.node.mdi.action.removeRecord(record.id);
  settings.save();
  expect(api.mdi.bulkUpdate).toHaveBeenCalledWith({ records: [] });
});
