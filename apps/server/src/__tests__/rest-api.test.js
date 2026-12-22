/* eslint-env jest */
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import settings from '../config/settings';
import config from '../services/configstore';
import monitor from '../services/monitor';
import store from '../store';
import createApp from '../app';
import legacyHashes from './__fixtures__/bcrypt-nodejs-hashes.json';

// Hashes in `legacyHashes` were generated with the removed `bcrypt-nodejs` 0.0.3
// (`$2a$10$...`). Existing ~/.cncrc files contain such hashes, so they must keep working.
const SECRET = 'rest-api-test-secret';

let tmpDir;
let server;
let baseUrl;

// Minimal HTTP client: resolves with { status, headers, text, json }.
const request = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const payload = (body === undefined || typeof body === 'string' || Buffer.isBuffer(body))
    ? body
    : JSON.stringify(body);
  const req = http.request(baseUrl + url, {
    method,
    headers: {
      ...(payload !== undefined && typeof body === 'object' && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    }
  }, (res) => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        // not JSON
      }
      resolve({ status: res.statusCode, headers: res.headers, text, json });
    });
  });
  req.on('error', reject);
  if (payload !== undefined) {
    req.write(payload);
  }
  req.end();
});

const signin = (name, password) => request('POST', '/api/signin', { body: { name, password } });
const auth = (token) => ({ Authorization: `Bearer ${token}` });

const waitFor = (predicate, timeoutMs = 3000) => new Promise((resolve, reject) => {
  const start = Date.now();
  const poll = () => {
    if (predicate()) {
      resolve();
    } else if (Date.now() - start > timeoutMs) {
      reject(new Error('timeout'));
    } else {
      setTimeout(poll, 20);
    }
  };
  poll();
});

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-rest-'));
  const watchDir = path.join(tmpDir, 'watch');
  const assetsDir = path.join(tmpDir, 'assets');
  fs.mkdirSync(watchDir);
  fs.mkdirSync(assetsDir);
  fs.writeFileSync(path.join(assetsDir, 'favicon.ico'), Buffer.alloc(16));
  fs.writeFileSync(path.join(watchDir, 'hello.nc'), 'G0 X1\n');

  const rcfile = path.join(tmpDir, '.cncrc');
  fs.writeFileSync(rcfile, JSON.stringify({
    secret: SECRET,
    users: [
      { id: 'u1', enabled: true, name: 'admin', password: legacyHashes.admin },
      { id: 'u2', enabled: true, name: 'unicode', password: legacyHashes['pässwörd€'] }
    ]
  }));

  settings.secret = SECRET;
  settings.rcfile = rcfile;
  settings.middleware.session.path = path.join(tmpDir, 'sessions');
  settings.assets.app.path = assetsDir;
  config.load(rcfile);
  monitor.start({ watchDirectory: watchDir });
  await waitFor(() => monitor.isConfigured());

  server = http.createServer(createApp());
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
  });
  monitor.stop();
  fs.unwatchFile(settings.rcfile);
  store.unset('controllers');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('sign-in', () => {
  test('bcryptjs accepts hashes created by bcrypt-nodejs, including non-ASCII passwords', () => {
    Object.keys(legacyHashes).forEach((password) => {
      expect(bcrypt.compareSync(password, legacyHashes[password])).toBe(true);
      expect(bcrypt.compareSync(password + 'x', legacyHashes[password])).toBe(false);
    });
  });

  test('logs in with a legacy bcrypt-nodejs hash and returns a verifiable HS256 token', async () => {
    const res = await signin('admin', 'admin');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ enabled: true, name: 'admin' });
    const payload = jwt.verify(res.json.token, SECRET, { algorithms: ['HS256'] });
    expect(payload).toMatchObject({ id: 'u1', name: 'admin' });
  });

  test('logs in with a non-ASCII legacy password', async () => {
    const res = await signin('unicode', 'pässwörd€');
    expect(res.status).toBe(200);
  });

  test('rejects a wrong password and an unknown user', async () => {
    expect((await signin('admin', 'nope')).status).toBe(401);
    expect((await signin('ghost', 'admin')).status).toBe(401);
  });

  test('an existing token can be re-validated through the token flow', async () => {
    const { json } = await signin('admin', 'admin');
    const res = await request('POST', '/api/signin', { body: { token: json.token } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ enabled: true, token: json.token, name: 'admin' });
  });

  test('a token for a non-existent user is refused', async () => {
    const token = jwt.sign({ id: 'zzz', name: 'ghost' }, SECRET, { expiresIn: '1h' });
    expect((await request('POST', '/api/signin', { body: { token } })).status).toBe(401);
  });

  test('new users are stored with bcryptjs hashes that verify', async () => {
    const { json } = await signin('admin', 'admin');
    const created = await request('POST', '/api/users', {
      headers: auth(json.token),
      body: { name: 'newuser', password: 's3cret' }
    });
    expect(created.status).toBe(200);
    const record = config.get('users').find(user => user.name === 'newuser');
    expect(record.password).toMatch(/^\$2[ab]\$10\$/);
    expect(bcrypt.compareSync('s3cret', record.password)).toBe(true);
    expect((await signin('newuser', 's3cret')).status).toBe(200);
  });
});

describe('protected routes', () => {
  test('are refused without a token', async () => {
    const res = await request('GET', '/api/state');
    expect(res.status).toBe(403);
  });

  test('are refused with a token signed by another secret', async () => {
    const token = jwt.sign({ id: 'u1', name: 'admin' }, 'wrong-secret');
    expect((await request('GET', '/api/state', { headers: auth(token) })).status).toBe(403);
  });

  test('are refused with an unsigned (alg none) token', async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: 'u1', name: 'admin' })}.`;
    expect((await request('GET', '/api/state', { headers: auth(token) })).status).toBe(403);
  });

  test('accept a valid Bearer token', async () => {
    const { json } = await signin('admin', 'admin');
    const res = await request('GET', '/api/state', { headers: auth(json.token) });
    expect(res.status).toBe(200);
  });

  test('accept the token as a query parameter fallback (form download)', async () => {
    const { json } = await signin('admin', 'admin');
    const res = await request('GET', `/api/state?token=${encodeURIComponent(json.token)}`);
    expect(res.status).toBe(200);
  });
});

describe('state', () => {
  let headers;
  beforeAll(async () => {
    headers = auth((await signin('admin', 'admin')).json.token);
  });

  test('sets and gets a value by key, and a whole subtree', async () => {
    const set = await request('POST', '/api/state?key=widgets.test', { headers, body: { a: 1, b: 'two' } });
    expect(set.status).toBe(200);
    expect(set.json).toEqual({ err: false });

    const one = await request('GET', '/api/state?key=widgets.test', { headers });
    expect(one.json).toEqual({ a: 1, b: 'two' });

    const merged = await request('POST', '/api/state', { headers, body: { other: { x: 1 } } });
    expect(merged.status).toBe(200);
    const all = await request('GET', '/api/state', { headers });
    expect(all.json).toMatchObject({ other: { x: 1 }, widgets: { test: { a: 1, b: 'two' } } });
  });

  test('unknown keys are 404 and DELETE removes a key', async () => {
    expect((await request('GET', '/api/state?key=nope.nothing', { headers })).status).toBe(404);
    expect((await request('DELETE', '/api/state?key=widgets.test', { headers })).json).toEqual({ err: false });
    expect((await request('GET', '/api/state?key=widgets.test', { headers })).status).toBe(404);
  });

  test('POST without a body does not throw', async () => {
    const res = await request('POST', '/api/state?key=empty', { headers });
    expect(res.status).toBe(200);
  });
});

describe('requests without a parsed body (Express 5: req.body is undefined)', () => {
  let headers;
  beforeAll(async () => {
    headers = auth((await signin('admin', 'admin')).json.token);
  });

  test('POST /api/gcode without a body is a 400, not a 500', async () => {
    const res = await request('POST', '/api/gcode', { headers });
    expect(res.status).toBe(400);
  });

  test('POST /api/machines without a body does not crash the handler', async () => {
    const res = await request('POST', '/api/machines', { headers });
    expect(res.status).toBe(400);
  });

  test('PUT /api/machines/:id without a body answers 404 for an unknown id', async () => {
    const res = await request('PUT', '/api/machines/unknown', { headers });
    expect(res.status).toBe(404);
  });

  test('DELETE /api/watch/file without a file is a 400', async () => {
    const res = await request('DELETE', '/api/watch/file', { headers });
    expect(res.status).toBe(400);
  });

  test('POST /api/watch/file/rename without a body is a 400', async () => {
    const res = await request('POST', '/api/watch/file/rename', { headers });
    expect(res.status).toBe(400);
  });
});

describe('watch directory', () => {
  let headers;
  beforeAll(async () => {
    headers = auth((await signin('admin', 'admin')).json.token);
  });

  test('status reports the directory as configured', async () => {
    const res = await request('GET', '/api/watch/status', { headers });
    expect(res.json).toEqual({ configured: true });
  });

  test('lists files', async () => {
    const res = await request('GET', '/api/watch/files', { headers });
    expect(res.status).toBe(200);
    expect(res.json.files.map(f => f.name)).toContain('hello.nc');
  });

  test('reads a file by query (GET, no body) and by JSON body (POST)', async () => {
    const byQuery = await request('GET', '/api/watch/file?file=hello.nc', { headers });
    expect(byQuery.status).toBe(200);
    expect(byQuery.json).toEqual({ file: 'hello.nc', data: 'G0 X1\n' });

    const byBody = await request('POST', '/api/watch/file', { headers, body: { file: 'hello.nc' } });
    expect(byBody.json.data).toBe('G0 X1\n');
  });

  test('reading a missing file is a 404', async () => {
    expect((await request('GET', '/api/watch/file?file=missing.nc', { headers })).status).toBe(404);
  });

  test('writes a JSON body and streams an application/octet-stream upload', async () => {
    const viaJson = await request('PUT', '/api/watch/file', { headers, body: { file: 'json.nc', data: 'G1 X2\n' } });
    expect(viaJson.status).toBe(200);
    expect(fs.readFileSync(path.join(tmpDir, 'watch', 'json.nc'), 'utf8')).toBe('G1 X2\n');

    const raw = Buffer.from('G1 X3\nG1 X4\n');
    const viaStream = await request('PUT', '/api/watch/file?file=stream.nc', {
      headers: { ...headers, 'Content-Type': 'application/octet-stream' },
      body: raw
    });
    expect(viaStream.status).toBe(200);
    expect(fs.readFileSync(path.join(tmpDir, 'watch', 'stream.nc'))).toEqual(raw);
  });

  test('renames and deletes a file', async () => {
    await request('PUT', '/api/watch/file', { headers, body: { file: 'tmp.nc', data: 'x' } });
    const renamed = await request('POST', '/api/watch/file/rename', { headers, body: { file: 'tmp.nc', to: 'tmp2.nc' } });
    expect(renamed.json).toEqual({ file: 'tmp2.nc' });
    const deleted = await request('DELETE', '/api/watch/file?file=tmp2.nc', { headers });
    expect(deleted.status).toBe(200);
    expect(fs.existsSync(path.join(tmpDir, 'watch', 'tmp2.nc'))).toBe(false);
  });
});

describe('server file library (POST /api/watch/files)', () => {
  let headers;
  const dir = () => path.join(tmpDir, 'watch');
  const upload = (body, h = headers) => request('POST', '/api/watch/files', { headers: h, body });

  beforeAll(async () => {
    headers = auth((await signin('admin', 'admin')).json.token);
  });

  test('requires authentication', async () => {
    const res = await upload({ name: 'anon.nc', content: 'G0 X1\n' }, {});
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(fs.existsSync(path.join(dir(), 'anon.nc'))).toBe(false);
  });

  test('accepts G-code larger than 1 MB (validator string limit must not apply to the content)', async () => {
    const content = 'G1 X1.000 Y2.000 F1000\n'.repeat(120000); // ~2.8 MB
    const res = await upload({ name: 'large-program.nc', content });
    expect(res.status).toBe(200);
    expect(fs.statSync(path.join(dir(), 'large-program.nc')).size).toBe(Buffer.byteLength(content));
  });

  test('POST /api/gcode does not reject large programs in validation', async () => {
    const gcode = 'G1 X1.000 Y2.000 F1000\n'.repeat(120000);
    const res = await request('POST', '/api/gcode', { headers, body: { port: '/dev/none', name: 'big.nc', gcode } });
    // no open port in this test: the route answers ENOPORT (404) — the point is that it is not a 400 validation error
    expect(res.status).not.toBe(400);
  });

  test('saves a file and lists it newest first with size and mtime', async () => {
    const res = await upload({ name: 'new.nc', content: 'G0 X1\nG0 X2\n' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ file: 'new.nc' });
    expect(fs.readFileSync(path.join(dir(), 'new.nc'), 'utf8')).toBe('G0 X1\nG0 X2\n');
    expect(fs.readdirSync(dir()).filter(n => n.endsWith('.tmp'))).toEqual([]);

    const old = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(path.join(dir(), 'hello.nc'), old, old);
    const list = await request('GET', '/api/watch/files', { headers });
    const names = list.json.files.map(f => f.name);
    expect(names.indexOf('new.nc')).toBeLessThan(names.indexOf('hello.nc'));
    const entry = list.json.files.find(f => f.name === 'new.nc');
    expect(entry.size).toBe(12);
    expect(new Date(entry.mtime).getTime()).toBeGreaterThan(old.getTime());
    expect(names.some(n => n.startsWith('.'))).toBe(false);
  });

  test('answers 409 with a suggested name when the file exists, and keeps the original', async () => {
    await upload({ name: 'dup.nc', content: 'one' });
    const res = await upload({ name: 'dup.nc', content: 'two' });
    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ exists: true, suggestedName: 'dup (1).nc' });
    expect(fs.readFileSync(path.join(dir(), 'dup.nc'), 'utf8')).toBe('one');
  });

  test('overwrite replaces the file', async () => {
    const res = await upload({ name: 'dup.nc', content: 'three', overwrite: true });
    expect(res.status).toBe(200);
    expect(fs.readFileSync(path.join(dir(), 'dup.nc'), 'utf8')).toBe('three');
  });

  test('rename keeps both and numbers past taken names', async () => {
    const first = await upload({ name: 'dup.nc', content: 'a', rename: true });
    expect(first.json).toEqual({ file: 'dup (1).nc' });
    const second = await upload({ name: 'dup.nc', content: 'b', rename: true });
    expect(second.json).toEqual({ file: 'dup (2).nc' });
    expect((await upload({ name: 'dup.nc', content: 'c' })).json.suggestedName).toBe('dup (3).nc');
    expect(fs.readFileSync(path.join(dir(), 'dup.nc'), 'utf8')).toBe('three');
    expect(fs.readFileSync(path.join(dir(), 'dup (2).nc'), 'utf8')).toBe('b');
  });

  test.each([
    ['traversal', '../x.nc'],
    ['nested traversal', 'a/../../x.nc'],
    ['subdirectory', 'sub/x.nc'],
    ['absolute path', '/tmp/x.nc'],
    ['windows path', 'C:\\x.nc'],
    ['NUL byte', 'x\0.nc'],
    ['leading dot', '.hidden.nc'],
    ['empty name', '']
  ])('rejects %s', async (label, name) => {
    const res = await upload({ name, content: 'G0 X1\n' });
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(tmpDir, 'x.nc'))).toBe(false);
    expect(fs.existsSync('/tmp/x.nc')).toBe(false);
  });

  test('rejects a missing name or non-string content', async () => {
    expect((await upload({ content: 'x' })).status).toBe(400);
    expect((await upload({ name: 'a.nc' })).status).toBe(400);
    expect((await upload({ name: 'a.nc', content: 5 })).status).toBe(400);
  });

  test('rejects a file extension that is not G-code', async () => {
    const res = await upload({ name: 'script.sh', content: 'rm -rf /' });
    expect(res.status).toBe(415);
    expect(fs.existsSync(path.join(dir(), 'script.sh'))).toBe(false);
  });

  test('rejects content above the size limit', async () => {
    const { upload: limits } = settings.middleware;
    const previous = limits.maxFileSize;
    limits.maxFileSize = 8;
    try {
      const res = await upload({ name: 'big.nc', content: 'G0 X1000000\n' });
      expect(res.status).toBe(413);
      expect(fs.existsSync(path.join(dir(), 'big.nc'))).toBe(false);
    } finally {
      limits.maxFileSize = previous;
    }
  });

  test('does not follow a symlinked name out of the folder when overwriting', async () => {
    const outside = path.join(tmpDir, 'outside.txt');
    fs.writeFileSync(outside, 'keep');
    fs.symlinkSync(outside, path.join(dir(), 'link.nc'));
    const res = await upload({ name: 'link.nc', content: 'new', overwrite: true });
    expect(res.status).toBe(200);
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
  });
});

describe('G-code download (form POST without multipart)', () => {
  const port = '/dev/ttyTEST';

  beforeAll(() => {
    store.set(`controllers["${port}"]`, { sender: { state: { name: 'part.nc', gcode: 'G0 X9\n' } } });
  });

  afterAll(() => {
    store.unset(`controllers["${port}"]`);
  });

  test('accepts the urlencoded form with port and token fields', async () => {
    const { json } = await signin('admin', 'admin');
    const form = `port=${encodeURIComponent(port)}&token=${encodeURIComponent(json.token)}`;
    const res = await request('POST', '/api/gcode/download', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename=part.nc');
    expect(res.text).toBe('G0 X9\n');
  });

  test('is refused without a token', async () => {
    const res = await request('POST', '/api/gcode/download', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `port=${encodeURIComponent(port)}`
    });
    expect(res.status).toBe(403);
  });

  test('the Bearer GET variant works as well', async () => {
    const { json } = await signin('admin', 'admin');
    const res = await request('GET', `/api/gcode/download?port=${encodeURIComponent(port)}`, { headers: auth(json.token) });
    expect(res.text).toBe('G0 X9\n');
  });
});

describe('not found handling', () => {
  test('unknown route answers 404 as JSON for JSON clients', async () => {
    const res = await request('GET', '/does/not/exist', { headers: { Accept: 'application/json' } });
    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Not found' });
  });

  test('unknown API route without a token is refused, with a token it is 404', async () => {
    expect((await request('GET', '/api/nothing')).status).toBe(403);
    const { json } = await signin('admin', 'admin');
    const res = await request('GET', '/api/nothing', { headers: { ...auth(json.token), Accept: 'application/json' } });
    expect(res.status).toBe(404);
  });

  test('unknown id of a CRUD resource is a 404', async () => {
    const { json } = await signin('admin', 'admin');
    expect((await request('GET', '/api/commands/unknown', { headers: auth(json.token) })).status).toBe(404);
  });
});

describe('error contract (PLAN 2.7b)', () => {
  let token;

  beforeAll(async () => {
    token = (await signin('admin', 'admin')).json.token;
  });

  const authed = () => ({ ...auth(token), 'Content-Type': 'application/json' });

  test('a validation failure answers 400 { code, message, details } and keeps msg for older clients', async () => {
    const res = await request('POST', '/api/commands', { headers: authed(), body: '{"title":"t"}' });
    expect(res.status).toBe(400);
    expect(res.json).toEqual({
      code: 'EINVAL',
      message: 'Invalid request',
      msg: 'Invalid request',
      details: [{ path: 'body.commands', message: 'is required' }],
    });
  });

  test('malformed JSON is a 400 in the same shape, not a swallowed error', async () => {
    const res = await request('POST', '/api/commands', { headers: authed(), body: '{"title":' });
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({ code: 'EINVAL', message: 'Malformed request body' });
  });

  test('an unknown /api route is a JSON 404', async () => {
    const res = await request('GET', '/api/does-not-exist', { headers: auth(token) });
    expect(res.status).toBe(404);
    expect(res.json).toMatchObject({ code: 'ENOENT', message: 'Not found' });
  });

  test('a signin token that does not verify is 401 EAUTH', async () => {
    const res = await request('POST', '/api/signin', { body: { token: 'not-a-jwt' } });
    expect(res.status).toBe(401);
    expect(res.json).toMatchObject({ code: 'EAUTH' });
  });

  test('state keys that would reach a prototype are refused', async () => {
    const res = await request('GET', '/api/state?key=__proto__.polluted', { headers: auth(token) });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('EINVAL');
  });
});
