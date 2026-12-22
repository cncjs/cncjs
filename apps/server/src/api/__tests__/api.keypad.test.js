/* eslint-env jest */
// REST surface of the wireless keypad: read, validated write, device list.
import http from 'http';
import express from 'express';
import { protectedRoutes } from '../routes';
import { apiErrorHandler, sendError } from '../errors';

jest.mock('../../lib/logger', () => require('../../controllers/Grbl/__tests__/helpers/silentLogger'));

jest.mock('../../services/configstore', () => {
  const lodash = require('lodash');
  const data = {};
  const listeners = {};
  const configstore = {
    data,
    get: jest.fn((key, fallback) => (key === undefined ? data : lodash.get(data, key, fallback))),
    set: jest.fn((key, value) => lodash.set(data, key, value)),
    on: jest.fn((event, fn) => { listeners[event] = fn; }),
    removeListener: jest.fn(),
  };
  return { __esModule: true, default: configstore };
});

jest.mock('../../services/keypad/devices', () => ({
  ...jest.requireActual('../../services/keypad/devices'),
  listKeypadDevices: jest.fn(async () => [{ path: '/dev/input/by-id/usb-X-event-kbd', name: 'X', kind: 'kbd' }]),
}));

// eslint-disable-next-line import/first
import config from '../../services/configstore';
// eslint-disable-next-line import/first
import keypad from '../../services/keypad';

let server;
let base;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  protectedRoutes.forEach(([method, path, handler]) => app[method]('/' + path, handler));
  app.use('/api', (req, res) => sendError(res, 404, 'ENOENT', 'Not found'));
  app.use('/api', apiErrorHandler);
  server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => new Promise(resolve => server.close(resolve)));

beforeEach(() => {
  Object.keys(config.data).forEach(key => delete config.data[key]);
  keypad.stop(); // a fresh service per test
});

const call = async (method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

describe('GET /api/keypad', () => {
  it('returns the defaults and a disabled status when nothing is configured', async () => {
    const res = await call('GET', '/api/keypad');
    expect(res.status).toBe(200);
    expect(res.body.config).toMatchObject({ enabled: false, mode: 'step', steps: [0.01, 0.1, 1, 10], feedrate: 1000 });
    expect(res.body.config.mapping.KEY_KP6).toBe('jog:x+');
    expect(res.body.status).toMatchObject({ enabled: false, connected: false, step: 1 });
  });
});

describe('PUT /api/keypad', () => {
  it('saves the given fields into .cncrc, keeps the others and answers with the new state', async () => {
    const res = await call('PUT', '/api/keypad', { steps: [0.5, 5], feedrate: 300, mapping: { KEY_A: 'step:next' } });
    expect(res.status).toBe(200);
    expect(res.body.config).toMatchObject({ enabled: false, steps: [0.5, 5], feedrate: 300, mapping: { KEY_A: 'step:next' } });
    expect(res.body.status).toMatchObject({ steps: [0.5, 5], step: 0.5 });
    expect(config.data.keypad).toMatchObject({ steps: [0.5, 5], feedrate: 300 });

    const second = await call('PUT', '/api/keypad', { port: '/dev/ttyUSB0' });
    expect(second.body.config).toMatchObject({ port: '/dev/ttyUSB0', steps: [0.5, 5], mapping: { KEY_A: 'step:next' } });
  });

  it.each([
    ['unknown key', { mapping: { KEY_NOPE: 'jog:x+' } }, 'body.mapping.KEY_NOPE'],
    ['unknown action', { mapping: { KEY_A: 'format-disk' } }, 'body.mapping.KEY_A'],
    ['non-string action', { mapping: { KEY_A: 3 } }, 'body.mapping.KEY_A'],
    ['bad mode', { mode: 'fast' }, 'body.mode'],
    ['empty steps', { steps: [] }, 'body.steps'],
    ['negative step', { steps: [-1] }, 'body.steps[0]'],
    ['too many steps', { steps: new Array(13).fill(1) }, 'body.steps'],
    ['zero feedrate', { feedrate: 0 }, 'body.feedrate'],
    ['string enabled', { enabled: 'yes' }, 'body.enabled'],
    ['prototype key', JSON.parse('{"mapping":{"__proto__":"reset"}}'), 'body.mapping.__proto__'],
  ])('rejects %s with 400 and the offending path', async (_name, body, path) => {
    const res = await call('PUT', '/api/keypad', body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('EINVAL');
    expect(res.body.details.map((d) => d.path)).toContain(path);
    expect(config.data.keypad).toBeUndefined();
  });
});

describe('GET /api/keypad/devices', () => {
  it('lists the candidate devices', async () => {
    const res = await call('GET', '/api/keypad/devices');
    expect(res.status).toBe(200);
    expect(res.body.devices).toEqual([{ path: '/dev/input/by-id/usb-X-event-kbd', name: 'X', kind: 'kbd' }]);
  });
});
