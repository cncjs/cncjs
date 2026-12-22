/* eslint-env jest */
/**
 * Invalid inputs of every REST route, through a real Express stack (JSON body parser, the real route
 * table, the API error handler) with the config store, controller store and watch monitor stubbed.
 * Each failing request must answer `{ code, message, msg, details? }` with the right status.
 */
import http from 'http';
import express from 'express';
import store from '../../store';
import { publicRoutes, protectedRoutes } from '../routes';
import { apiErrorHandler, sendError } from '../errors';

jest.mock('../../services/configstore', () => {
  const lodash = require('lodash');
  const data = {};
  const configstore = {
    data,
    get: jest.fn((key, fallback) => (key === undefined ? data : lodash.get(data, key, fallback))),
    has: jest.fn((key) => lodash.has(data, key)),
    set: jest.fn((key, value) => lodash.set(data, key, value)),
    unset: jest.fn((key) => lodash.unset(data, key)),
  };
  return { __esModule: true, default: configstore };
});

jest.mock('../../services/monitor', () => ({
  __esModule: true,
  default: {
    isConfigured: jest.fn(() => true),
    listFiles: jest.fn(() => Promise.resolve([])),
    saveFile: jest.fn(() => Promise.resolve({ name: 'a.nc' })),
    readFile: jest.fn((file, cb) => cb(null, 'G0')),
    writeFile: jest.fn((file, data, cb) => cb(null)),
    writeStream: jest.fn((file, req, options, cb) => cb(null)),
    renameFile: jest.fn((file, to, cb) => cb(null)),
    deleteFile: jest.fn((file, cb) => cb(null)),
  }
}));

// eslint-disable-next-line import/first
import config from '../../services/configstore';

let server;
let base;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  [...publicRoutes, ...protectedRoutes].forEach(([method, path, handler]) => app[method]('/' + path, handler));
  app.use('/api', (req, res) => sendError(res, 404, 'ENOENT', 'Not found'));
  app.use('/api', apiErrorHandler);
  server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => new Promise(resolve => server.close(resolve)));

beforeEach(() => {
  Object.keys(config.data).forEach(key => delete config.data[key]);
  config.data.users = [];
  store.clear();
  store.set('controllers', {});
});

const call = async (method, path, { body, headers, raw } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: raw ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = undefined;
  }
  return { status: res.status, body: json, text };
};

const expectError = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.body).toEqual(expect.objectContaining({ code, message: expect.any(String), msg: expect.any(String) }));
  expect(res.body.msg).toBe(res.body.message);
};

const detailPaths = (res) => (res.body.details || []).map(d => d.path);

// Records with the same CRUD surface
const RECORD_ROUTES = [
  ['commands', { title: 't', commands: 'G0' }, ['title', 'commands']],
  ['events', { event: 'startup', trigger: 'system', commands: 'ls' }, ['event', 'trigger', 'commands']],
  ['macros', { name: 'm', content: 'G0' }, ['name', 'content']],
  ['mdi', { name: 'm', command: 'G0' }, ['name', 'command']],
  ['machines', { name: 'm' }, ['name']],
];

describe.each(RECORD_ROUTES)('/api/%s', (name, valid, required) => {
  test('create rejects every missing or empty required field', async () => {
    for (const field of required) {
      const missing = { ...valid };
      delete missing[field];
      // eslint-disable-next-line no-await-in-loop
      const res = await call('POST', `/api/${name}`, { body: missing });
      expectError(res, 400, 'EINVAL');
      expect(detailPaths(res)).toContain(`body.${field}`);

      // eslint-disable-next-line no-await-in-loop
      expectError(await call('POST', `/api/${name}`, { body: { ...valid, [field]: '' } }), 400, 'EINVAL');
      // eslint-disable-next-line no-await-in-loop
      expectError(await call('POST', `/api/${name}`, { body: { ...valid, [field]: 5 } }), 400, 'EINVAL');
    }
  });

  test('create rejects a body that is not an object and malformed JSON', async () => {
    expectError(await call('POST', `/api/${name}`, { body: [] }), 400, 'EINVAL');
    expectError(await call('POST', `/api/${name}`, { body: '{"a":', raw: true, headers: { 'Content-Type': 'application/json' } }), 400, 'EINVAL');
  });

  test('create then read/update/delete work; unknown ids are 404', async () => {
    const created = await call('POST', `/api/${name}`, { body: valid });
    expect(created.status).toBe(200);
    const list = await call('GET', `/api/${name}`);
    expect(list.status).toBe(200);
    expect(list.body.records).toHaveLength(1);
    const { id } = list.body.records[0];

    expect((await call('GET', `/api/${name}/${id}`)).status).toBe(200);
    expectError(await call('GET', `/api/${name}/missing`), 404, 'ENOENT');
    expectError(await call('PUT', `/api/${name}/missing`, { body: {} }), 404, 'ENOENT');
    expectError(await call('DELETE', `/api/${name}/missing`), 404, 'ENOENT');
    expect((await call('PUT', `/api/${name}/${id}`, { body: {} })).status).toBe(200);
    expect((await call('DELETE', `/api/${name}/${id}`)).status).toBe(200);
  });

  test('update rejects wrongly typed fields', async () => {
    await call('POST', `/api/${name}`, { body: valid });
    const { id } = (await call('GET', `/api/${name}`)).body.records[0];
    const field = required[0];
    expectError(await call('PUT', `/api/${name}/${id}`, { body: { [field]: { nested: true } } }), 400, 'EINVAL');
    expectError(await call('PUT', `/api/${name}/${id}`, { body: [] }), 400, 'EINVAL');
  });

  test('paging parameters must be positive integers', async () => {
    expectError(await call('GET', `/api/${name}?paging=1&page=abc`), 400, 'EINVAL');
    expectError(await call('GET', `/api/${name}?paging=1&page=0`), 400, 'EINVAL');
    expectError(await call('GET', `/api/${name}?paging=1&pageLength=-3`), 400, 'EINVAL');
    expectError(await call('GET', `/api/${name}?paging=1&pageLength=100000`), 400, 'EINVAL');
    const ok = await call('GET', `/api/${name}?paging=1&page=1&pageLength=5`);
    expect(ok.status).toBe(200);
    expect(ok.body.pagination).toEqual({ page: 1, pageLength: 5, totalRecords: 0 });
  });
});

describe('/api/commands (extras)', () => {
  test('create requires a boolean "enabled" when present', async () => {
    expectError(await call('POST', '/api/commands', { body: { title: 't', commands: 'c', enabled: 'yes' } }), 400, 'EINVAL');
  });
  test('run of an unknown id is 404', async () => {
    expectError(await call('POST', '/api/commands/run/nope'), 404, 'ENOENT');
  });
});

describe('/api/mdi (extras)', () => {
  test('bulk update needs an array of objects', async () => {
    expectError(await call('PUT', '/api/mdi', { body: {} }), 400, 'EINVAL');
    expectError(await call('PUT', '/api/mdi', { body: { records: 'x' } }), 400, 'EINVAL');
    expectError(await call('PUT', '/api/mdi', { body: { records: [1] } }), 400, 'EINVAL');
    expect((await call('PUT', '/api/mdi', { body: { records: [{ name: 'a', command: 'G0' }] } })).body).toEqual({ err: null });
  });
  test('grid must be an object', async () => {
    expectError(await call('POST', '/api/mdi', { body: { name: 'a', command: 'G0', grid: 'x' } }), 400, 'EINVAL');
  });
});

describe('/api/machines (extras)', () => {
  test('limits must be numbers; numeric strings are accepted', async () => {
    expectError(await call('POST', '/api/machines', { body: { name: 'm', limits: { xmin: 'abc' } } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/machines', { body: { name: 'm', limits: 'x' } }), 400, 'EINVAL');
    expect((await call('POST', '/api/machines', { body: { name: 'm', limits: { xmin: '5' } } })).status).toBe(200);
  });
});

describe('/api/users and /api/signin', () => {
  test('create requires name and password strings', async () => {
    expectError(await call('POST', '/api/users', { body: { password: 'p' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/users', { body: { name: 'n' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/users', { body: { name: 'n', password: 42 } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/users', { body: { name: 'n', password: 'p', enabled: 'x' } }), 400, 'EINVAL');
  });

  test('duplicate user is 409, wrong old password is 412, unknown id is 404', async () => {
    expect((await call('POST', '/api/users', { body: { name: 'n', password: 'p' } })).status).toBe(200);
    expectError(await call('POST', '/api/users', { body: { name: 'n', password: 'p' } }), 409, 'EEXIST');
    const { id } = (await call('GET', '/api/users')).body.records[0];
    expectError(await call('PUT', `/api/users/${id}`, { body: { oldPassword: 'wrong', newPassword: 'x' } }), 412, 'EPRECOND');
    expectError(await call('PUT', `/api/users/${id}`, { body: { name: '' } }), 400, 'EINVAL');
    expectError(await call('PUT', `/api/users/${id}`, { body: { newPassword: 5 } }), 400, 'EINVAL');
    expectError(await call('GET', '/api/users/missing'), 404, 'ENOENT');
  });

  test('signin rejects wrong types and bad credentials', async () => {
    expectError(await call('POST', '/api/signin', { body: { name: 1 } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/signin', { body: { token: {} } }), 400, 'EINVAL');
    await call('POST', '/api/users', { body: { name: 'n', password: 'p' } });
    expectError(await call('POST', '/api/signin', { body: { name: 'n', password: 'bad' } }), 401, 'EAUTH');
    expectError(await call('POST', '/api/signin', { body: { token: 'not-a-jwt' } }), 401, 'EAUTH');
  });
});

describe('/api/state', () => {
  test('keys must be valid dotted paths', async () => {
    expectError(await call('GET', '/api/state?key=a..b'), 400, 'EINVAL');
    expectError(await call('GET', '/api/state?key=__proto__.x'), 400, 'EINVAL');
    expectError(await call('DELETE', '/api/state?key=constructor'), 400, 'EINVAL');
    expectError(await call('POST', '/api/state?key=a.prototype', { body: { v: 1 } }), 400, 'EINVAL');
  });

  test('the body must be an object without prototype-polluting keys', async () => {
    expectError(await call('POST', '/api/state', { body: [1] }), 400, 'EINVAL');
    expectError(await call('POST', '/api/state', { raw: true, body: '{"a":{"__proto__":{"x":1}}}', headers: { 'Content-Type': 'application/json' } }), 400, 'EINVAL');
    expect({}.x).toBeUndefined();
  });

  test('unknown keys are 404; set/get/unset keep their shapes', async () => {
    expectError(await call('GET', '/api/state?key=nope'), 404, 'ENOENT');
    expectError(await call('DELETE', '/api/state?key=nope'), 404, 'ENOENT');
    expect((await call('POST', '/api/state', { body: { a: { b: 1 } } })).body).toEqual({ err: false });
    expect((await call('GET', '/api/state?key=a.b')).body).toBe(1);
    expect((await call('DELETE', '/api/state?key=a.b')).body).toEqual({ err: false });
  });
});

describe('/api/tool', () => {
  test('unknown keys and non-objects are 400', async () => {
    const res = await call('POST', '/api/tool', { body: { bogus: 1 } });
    expectError(res, 400, 'EINVAL');
    expect(detailPaths(res)).toEqual(['body.bogus']);
    expectError(await call('POST', '/api/tool', { body: [] }), 400, 'EINVAL');
    expect((await call('POST', '/api/tool', { body: { toolChangePolicy: 1 } })).body).toEqual({ err: false });
  });
});

describe('/api/gcode', () => {
  test('upload validates its body and the controller', async () => {
    expectError(await call('POST', '/api/gcode', { body: { gcode: 'G0' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/gcode', { body: { port: '/dev/x' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/gcode', { body: { port: '/dev/x', gcode: '' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/gcode', { body: { port: '/dev/x', gcode: 'G0', context: 'x' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/gcode', { body: { port: '/dev/x', gcode: 'G0' } }), 404, 'ENOPORT');
  });

  test('a G-code the controller refuses is 400, any other failure 500', async () => {
    const command = jest.fn((cmd, name, gcode, context, cb) => cb(new Error('Invalid G-code: name=a')));
    store.set('controllers["/dev/x"]', { command });
    const invalid = await call('POST', '/api/gcode', { body: { port: '/dev/x', name: 'a', gcode: 'G0' } });
    expectError(invalid, 400, 'EINVAL');
    command.mockImplementation((cmd, name, gcode, context, cb) => cb(new Error('disk')));
    expectError(await call('POST', '/api/gcode', { body: { port: '/dev/x', name: 'a', gcode: 'G0' } }), 500, 'EINTERNAL');
    command.mockImplementation((cmd, name, gcode, context, cb) => cb(null, { name: 'a' }));
    expect((await call('POST', '/api/gcode', { body: { port: '/dev/x', name: 'a', gcode: 'G0' } })).body).toEqual({ name: 'a' });
  });

  test('fetch and download need a known port', async () => {
    expectError(await call('GET', '/api/gcode'), 400, 'EINVAL');
    expectError(await call('GET', '/api/gcode?port=/dev/x'), 404, 'ENOPORT');
    expectError(await call('GET', '/api/gcode/download'), 400, 'EINVAL');
    expectError(await call('POST', '/api/gcode/download', { body: {} }), 400, 'EINVAL');
    expectError(await call('GET', '/api/gcode/download?port=/dev/x'), 404, 'ENOPORT');
  });
});

describe('/api/controllers', () => {
  test('lists the controllers', async () => {
    store.set('controllers["/dev/x"]', { status: { port: '/dev/x' } });
    expect((await call('GET', '/api/controllers')).body).toEqual([{ port: '/dev/x' }]);
  });
});

describe('/api/watch', () => {
  test('files: upload needs JSON, a name and string content', async () => {
    expectError(await call('POST', '/api/watch/files', { raw: true, body: 'x', headers: { 'Content-Type': 'text/plain' } }), 415, 'EBADEXTENSION');
    expectError(await call('POST', '/api/watch/files', { body: { content: 'G0' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/files', { body: { name: '', content: 'G0' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/files', { body: { name: 'a.nc' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/files', { body: { name: 'a.nc', content: 3 } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/files', { body: { name: 'a.nc', content: 'G0', overwrite: 'yes' } }), 400, 'EINVAL');
    expect((await call('POST', '/api/watch/files', { body: { name: 'a.nc', content: 'G0' } })).body).toEqual({ file: 'a.nc' });
  });

  test('files: a name collision keeps the legacy top-level fields', async () => {
    const monitor = require('../../services/monitor').default;
    const err = Object.assign(new Error('exists'), { code: 'EEXIST', suggestedName: 'a (1).nc' });
    monitor.saveFile.mockImplementationOnce(() => Promise.reject(err));
    const res = await call('POST', '/api/watch/files', { body: { name: 'a.nc', content: 'G0' } });
    expectError(res, 409, 'EEXIST');
    expect(res.body).toMatchObject({ exists: true, suggestedName: 'a (1).nc', details: { suggestedName: 'a (1).nc' } });
  });

  test('file: read/delete/rename need names; write needs a supported content type', async () => {
    expectError(await call('GET', '/api/watch/file'), 400, 'EINVAL');
    expectError(await call('GET', '/api/watch/file?file=a&file=b'), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/file', { body: { file: 5 } }), 400, 'EINVAL');
    expectError(await call('DELETE', '/api/watch/file'), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/file/rename', { body: { file: 'a' } }), 400, 'EINVAL');
    expectError(await call('POST', '/api/watch/file/rename', { body: { to: 'a' } }), 400, 'EINVAL');
    expectError(await call('PUT', '/api/watch/file', { body: { data: 'x' } }), 400, 'EINVAL');
    expectError(await call('PUT', '/api/watch/file', { body: { file: 'a', data: 3 } }), 400, 'EINVAL');
    expectError(await call('PUT', '/api/watch/file', { raw: true, body: 'x', headers: { 'Content-Type': 'text/plain' } }), 415, 'EBADEXTENSION');
    expect((await call('GET', '/api/watch/file?file=a.nc')).body).toEqual({ file: 'a.nc', data: 'G0' });
    expect((await call('POST', '/api/watch/file/rename', { body: { file: 'a', to: 'b' } })).body).toEqual({ file: 'b' });
  });

  test('monitor failures keep their status and expose the monitor code', async () => {
    const monitor = require('../../services/monitor').default;
    const fail = (code) => (file, cb) => cb(Object.assign(new Error(code), { code }));
    monitor.readFile.mockImplementationOnce(fail('ENOENT'));
    expectError(await call('GET', '/api/watch/file?file=a'), 404, 'ENOENT');
    monitor.deleteFile.mockImplementationOnce(fail('ENOTFILE'));
    expectError(await call('DELETE', '/api/watch/file', { body: { file: 'd' } }), 400, 'ENOTFILE');
    monitor.deleteFile.mockImplementationOnce(fail('EOTHER'));
    expectError(await call('DELETE', '/api/watch/file', { body: { file: 'd' } }), 500, 'EIO');
  });
});

describe('unknown routes and bodies', () => {
  test('an unknown /api route is a JSON 404', async () => {
    const res = await call('GET', '/api/nothing-here');
    expectError(res, 404, 'ENOENT');
  });

  test('an oversized or malformed JSON body is answered in the error shape', async () => {
    const res = await call('POST', '/api/commands', { raw: true, body: '{not json', headers: { 'Content-Type': 'application/json' } });
    expectError(res, 400, 'EINVAL');
  });
});
