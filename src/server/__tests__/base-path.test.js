/* eslint-env jest */
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

let mockServer;

jest.mock('webappengine', () => (options) => jest.requireActual('webappengine')(options)
  .on('ready', (server) => {
    mockServer = server;
  }));
// Skip session creation before it can touch the real home directory.
jest.mock('rimraf', () => ({
  sync: () => {
    throw new Error('sessions disabled in test');
  },
}));
jest.mock('../lib/logger', () => {
  const log = { debug: jest.fn(), error: jest.fn(), info: jest.fn(), silly: jest.fn(), verbose: jest.fn(), warn: jest.fn() };
  return { __esModule: true, default: () => log, setLevel: jest.fn() };
});

let cncengine;
let createServer;
let directory;
let configFile;

const start = (options) => new Promise((resolve, reject) => {
  createServer({ host: '127.0.0.1', port: 0, configFile, ...options }, (err, data) => (err ? reject(err) : resolve(data)));
});

const get = (url) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: mockServer.address().port, path: url, agent: false }, (res) => {
    let body = '';
    res.on('data', (chunk) => {
      body += chunk;
    });
    res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }));
  }).on('error', reject);
});

beforeEach(() => {
  // The server keeps state in module singletons, so each test loads its own copy.
  jest.resetModules();
  ({ createServer } = require('..'));
  cncengine = require('../services/cncengine').default;

  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-base-path-'));
  configFile = path.join(directory, 'cncrc');
  fs.mkdirSync(path.join(directory, 'pendant'));
  fs.writeFileSync(path.join(directory, 'pendant', 'index.html'), 'pendant page');
});

afterEach(async () => {
  fs.unwatchFile(configFile);
  if (mockServer) {
    const closed = new Promise(resolve => {
      mockServer.once('close', resolve);
    });
    cncengine.stop(); // also closes the HTTP server
    await closed;
    mockServer = null;
  }
  fs.rmSync(directory, { recursive: true, force: true });
});

test.each([
  ['the default', {}, {}, '/'],
  ['the option', { basePath: '/cnc' }, {}, '/cnc/'],
  ['the config file', {}, { basePath: 'shop/cnc' }, '/shop/cnc/'],
  ['the option over the config file', { basePath: '/cnc/' }, { basePath: '/other/' }, '/cnc/'],
])('serves everything under the base path from %s', async (name, options, rc, basePath) => {
  fs.writeFileSync(configFile, JSON.stringify(rc));
  const mountPoints = [{ route: '/pendant', target: path.join(directory, 'pendant') }];

  const data = await start({ ...options, mountPoints });

  expect(data.basePath).toBe(basePath);
  expect(data.mountPoints[0].route).toBe(`${basePath}pendant`);
  expect((await get(`${basePath}manifest.webmanifest`)).status).toBe(200);
  expect((await get(`${basePath}api/state`)).status).toBe(403); // reaches the API, which requires a token
  expect(await get(`${basePath}pendant/`)).toMatchObject({ status: 200, body: 'pendant page' });
  expect((await get(`${basePath}socket.io/?transport=none`)).body).toContain('Transport unknown'); // reaches Socket.IO
});

test('serves nothing at the root and adds a missing trailing slash', async () => {
  const mountPoints = [{ route: '/pendant', target: path.join(directory, 'pendant') }];
  await start({ basePath: '/cnc/', mountPoints });

  expect(await get('/cnc?lang=de')).toMatchObject({ status: 301, location: '/cnc/?lang=de' });
  expect((await get('/manifest.webmanifest')).status).toBe(404);
  expect((await get('/api/state')).status).toBe(404);
  expect((await get('/pendant/')).status).toBe(404);
  expect((await get('/socket.io/?transport=none')).status).toBe(404);
});
