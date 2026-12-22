/* eslint-env jest */
// keypad:status / keypad:learn over a real Socket.IO connection, with the test-only virtual keypad (CNCJS_KEYPAD_FAKE).
import http from 'http';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import settings from '../../../config/settings';
import config from '../../configstore';
import CNCEngine from '../../cncengine/CNCEngine';

jest.mock('../../../lib/logger', () => require('../../../controllers/Grbl/__tests__/helpers/silentLogger'));

const secret = 'test-secret';

let httpServer;
let engine;
let socket;
let statuses;

const start = async ({ fake }) => {
  if (fake) {
    process.env.CNCJS_KEYPAD_FAKE = '1';
  } else {
    delete process.env.CNCJS_KEYPAD_FAKE;
  }
  settings.secret = secret;
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => (key === 'keypad' ? { enabled: true } : defaultValue));
  httpServer = http.createServer();
  engine = new CNCEngine();
  engine.start(httpServer, 'Grbl');
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  statuses = [];
  socket = connect(`http://127.0.0.1:${httpServer.address().port}`, {
    forceNew: true, reconnection: false, auth: { token: jwt.sign({ id: 'u1', name: 'alice' }, secret) },
  });
  socket.on('keypad:status', (status) => statuses.push(status));
  await new Promise((resolve) => socket.on('startup', resolve));
};

const until = async (predicate) => {
  for (let i = 0; i < 100 && !predicate(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(predicate()).toBe(true);
};

afterEach(async () => {
  socket.close();
  engine.stop();
  await new Promise((resolve) => httpServer.close(resolve));
  delete process.env.CNCJS_KEYPAD_FAKE;
  jest.restoreAllMocks();
});

describe('with the virtual keypad', () => {
  beforeEach(() => start({ fake: true }));

  it('sends the status on connect and again when the device comes up', async () => {
    await until(() => statuses.length > 0);
    await until(() => statuses[statuses.length - 1].connected);
    expect(statuses[statuses.length - 1]).toMatchObject({ enabled: true, connected: true, deviceName: 'Fake Keypad', step: 1 });
  });

  it('learns the next key through keypad:learn, without running its action', async () => {
    await until(() => statuses.some((s) => s.connected));
    const learned = new Promise((resolve) => socket.emit('keypad:learn', (err, result) => resolve({ err, result })));
    await until(() => statuses[statuses.length - 1].learning);
    socket.emit('keypad:fake', { key: 'KEY_KPPLUS', value: 1 }); // would cycle the step
    await expect(learned).resolves.toEqual({ err: null, result: { code: 78, name: 'KEY_KPPLUS' } });
    expect(statuses[statuses.length - 1].step).toBe(1);
  });

  it('an injected key press drives the status (step cycling, lastKey)', async () => {
    await until(() => statuses.some((s) => s.connected));
    socket.emit('keypad:fake', { key: 'KEY_KPPLUS', value: 1 });
    await until(() => statuses[statuses.length - 1].step === 10);
    expect(statuses[statuses.length - 1].lastKey).toMatchObject({ name: 'KEY_KPPLUS' });
  });

  it('cancels a pending learn when asked to', async () => {
    await until(() => statuses.some((s) => s.connected));
    const learned = new Promise((resolve) => socket.emit('keypad:learn', (err) => resolve(err)));
    await until(() => statuses[statuses.length - 1].learning);
    socket.emit('keypad:learn:cancel');
    await expect(learned).resolves.toMatchObject({ code: 'ERR_KEYPAD_LEARN_CANCELLED' });
  });
});

describe('without CNCJS_KEYPAD_FAKE (production)', () => {
  beforeEach(() => start({ fake: false }));

  it('has no virtual keypad and ignores keypad:fake', async () => {
    await until(() => statuses.length > 0);
    socket.emit('keypad:fake', { key: 'KEY_KPPLUS', value: 1 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(statuses.every((s) => s.step === 1)).toBe(true);
    expect(statuses.some((s) => s.deviceName === 'Fake Keypad')).toBe(false);
  });
});
