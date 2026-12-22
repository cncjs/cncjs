/* eslint-env jest */
import http from 'http';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import legacyIo from 'socket.io-client-v2';
import settings from '../../../config/settings';
import config from '../../configstore';
import CNCEngine, { MAX_HTTP_BUFFER_SIZE } from '../CNCEngine';

jest.mock('../../../lib/logger', () => () => ({
  debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), silly: jest.fn()
}));

const secret = 'test-secret';
const sign = (user = { id: 'u1', name: 'alice' }) => jwt.sign(user, secret);

let httpServer;
let engine;
let url;
let clients;

const track = (socket) => {
  clients.push(socket);
  return socket;
};

// Resolves with the first of: 'startup' (accepted) or an error (rejected).
const outcome = (socket) => new Promise((resolve) => {
  socket.on('startup', () => resolve('accepted'));
  socket.on('connect_error', (err) => resolve(`rejected: ${err.message}`));
});

const startEngine = async (allowedOrigins) => {
  config.get.mockImplementation((key, defaultValue) => (key === 'allowedOrigins' && allowedOrigins ? allowedOrigins : defaultValue));
  httpServer = http.createServer();
  engine = new CNCEngine();
  engine.start(httpServer, 'Grbl');
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${httpServer.address().port}`;
};

beforeEach(async () => {
  clients = [];
  settings.secret = secret;
  settings.allowRemoteAccess = false;
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  await startEngine();
});

afterEach(async () => {
  clients.forEach(socket => socket.close());
  engine.stop();
  await new Promise(resolve => httpServer.close(resolve));
  jest.restoreAllMocks();
});

describe('handshake authentication', () => {
  test('accepts the token in handshake.auth', async () => {
    const socket = track(connect(url, { forceNew: true, reconnection: false, auth: { token: sign() } }));
    await expect(outcome(socket)).resolves.toBe('accepted');
  });

  test('accepts the legacy ?token= query (Socket.IO 4 client)', async () => {
    const socket = track(connect(url, { forceNew: true, reconnection: false, query: { token: sign() } }));
    await expect(outcome(socket)).resolves.toBe('accepted');
  });

  test('rejects a missing token', async () => {
    const socket = track(connect(url, { forceNew: true, reconnection: false }));
    await expect(outcome(socket)).resolves.toMatch(/^rejected: Authentication error/);
  });

  test('rejects an invalid token and does not reconnect', async () => {
    const socket = track(connect(url, { forceNew: true, auth: { token: 'garbage' } }));
    await expect(outcome(socket)).resolves.toMatch(/^rejected: Authentication error/);
    expect(socket.active).toBe(false);
  });

  test('rejects a token signed with another secret', async () => {
    const forged = jwt.sign({ id: 'u1', name: 'alice' }, 'other-secret');
    const socket = track(connect(url, { forceNew: true, reconnection: false, auth: { token: forged } }));
    await expect(outcome(socket)).resolves.toMatch(/^rejected: Authentication error/);
  });

  test('accepts any signed user when no users are configured (auth disabled)', async () => {
    const socket = track(connect(url, { forceNew: true, reconnection: false, auth: { token: sign({}) } }));
    await expect(outcome(socket)).resolves.toBe('accepted');
  });

  test('rejects a signed user that is not in the configured user list', async () => {
    config.get.mockImplementation((key, defaultValue) => (
      key === 'users' ? [{ id: 'u2', name: 'bob', enabled: true }] : defaultValue
    ));
    const socket = track(connect(url, { forceNew: true, reconnection: false, auth: { token: sign() } }));
    await expect(outcome(socket)).resolves.toMatch(/^rejected: Unauthorized user/);
  });
});

describe('payload size', () => {
  test('keeps a 100 MB-class limit (Socket.IO 4 would default to 1 MB)', () => {
    expect(MAX_HTTP_BUFFER_SIZE).toBe(100 * 1024 * 1024);
    expect(engine.io.opts.maxHttpBufferSize).toBe(MAX_HTTP_BUFFER_SIZE);
  });

  test('delivers a ~5 MB gcode:load sized payload over a real socket', async () => {
    const socket = track(connect(url, { forceNew: true, reconnection: false, auth: { token: sign() } }));
    await outcome(socket);

    const gcode = 'G1 X10.000 Y10.000 F1000\n'.repeat(210000); // ~5 MB
    expect(gcode.length).toBeGreaterThan(5 * 1000 * 1000);

    const received = new Promise((resolve) => {
      const [serverSocket] = engine.sockets;
      serverSocket.on('command', (port, cmd, name, data, ack) => resolve({ port, cmd, name, length: data.length, ack }));
    });
    socket.emit('command', '/dev/ttyTEST', 'gcode:load', 'big.nc', gcode, () => {});
    const result = await received;
    expect(result).toMatchObject({ port: '/dev/ttyTEST', cmd: 'gcode:load', name: 'big.nc', length: gcode.length });
  });
});

describe('legacy Engine.IO v3 clients (cncjs-pendant-*, socket.io-client 2.x)', () => {
  test('connect with ?token= and receive startup', async () => {
    const socket = track(legacyIo(url, { forceNew: true, reconnection: false, query: `token=${sign()}` }));
    await expect(outcome(socket)).resolves.toBe('accepted');
  });

  test('a missing token is rejected', async () => {
    const socket = track(legacyIo(url, { forceNew: true, reconnection: false }));
    const result = await new Promise((resolve) => {
      socket.on('startup', () => resolve('accepted'));
      socket.on('error', (err) => resolve(`rejected: ${err}`));
      socket.on('connect_error', (err) => resolve(`rejected: ${err}`));
    });
    expect(result).toMatch(/rejected/);
  });
});

// Engine.IO polling handshake as a browser would send it (Origin header set).
const handshake = (origin) => fetch(`${url}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: origin } });

describe('cross-origin access (allowedOrigins)', () => {
  const restart = async (allowedOrigins) => {
    engine.stop();
    await new Promise(resolve => httpServer.close(resolve));
    await startEngine(allowedOrigins);
  };

  test('default: no CORS headers for a foreign origin, and no preflight approval', async () => {
    const res = await handshake('http://192.168.1.50:3000');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://192.168.1.50:3000', 'Access-Control-Request-Method': 'GET' }
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('a listed origin gets CORS headers and can connect', async () => {
    await restart(['http://192.168.1.50:3000']);
    const res = await handshake('http://192.168.1.50:3000');
    expect(res.headers.get('access-control-allow-origin')).toBe('http://192.168.1.50:3000');
    const socket = track(connect(url, {
      forceNew: true, reconnection: false, auth: { token: sign() }, extraHeaders: { Origin: 'http://192.168.1.50:3000' }
    }));
    await expect(outcome(socket)).resolves.toBe('accepted');
  });

  test('an origin that is not listed gets no CORS headers', async () => {
    await restart(['http://192.168.1.50:3000']);
    const res = await handshake('http://evil.example');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});
