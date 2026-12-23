/* eslint-env jest */
import config from '../../services/configstore';
import * as probe from '../api.probe';

const PROFILE = { name: '3D probe', kind: '3d-probe', operations: ['z', 'edge'] };

let stored;

const call = (handler, { body, id } = {}) => {
  const res = { statusCode: 200 };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (payload) => {
    res.payload = payload;
    return res;
  };
  handler({ body, params: { id }, query: {} }, res);
  return res;
};

beforeEach(() => {
  stored = undefined;
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => stored ?? defaultValue);
  jest.spyOn(config, 'set').mockImplementation((key, value) => {
    expect(key).toBe('probe.profiles');
    stored = value;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('creates, reads, updates and deletes a profile', () => {
  const { id } = call(probe.create, { body: PROFILE }).payload;
  expect(call(probe.fetch).payload.records).toMatchObject([{ id, ...PROFILE, tipDiameter: 2 }]);

  expect(call(probe.update, { id, body: { tipDiameter: 3 } }).payload).toMatchObject({ id, name: '3D probe', tipDiameter: 3 });
  expect(call(probe.read, { id }).payload.tipDiameter).toBe(3);

  expect(call(probe.__delete, { id }).payload).toEqual({ id });
  expect(call(probe.fetch).payload).toEqual({ records: [] });
});

test('refuses an invalid profile and stores nothing', () => {
  const res = call(probe.create, { body: { ...PROFILE, fastFeedrate: 0 } });

  expect(res.statusCode).toBe(400);
  expect(res.payload.msg).toContain('"fastFeedrate"');
  expect(config.set).not.toHaveBeenCalled();
});

test('an update cannot change the ID', () => {
  const { id } = call(probe.create, { body: PROFILE }).payload;

  expect(call(probe.update, { id, body: { id: 'other' } }).payload.id).toBe(id);
});

test.each(['read', 'update', '__delete'])('%s answers 404 for an unknown profile', (name) => {
  expect(call(probe[name], { id: 'unknown', body: {} }).statusCode).toBe(404);
});

test('survives a configuration that is not a list', () => {
  stored = { broken: true };

  expect(call(probe.fetch).payload).toEqual({ records: [] });
});
