/* eslint-env jest */
/**
 * Engine-level contract of `open`, `close`, `command` and `session:resume` (PLAN 2.7c F5, F6, F8), with
 * a stand-in controller class so no serial port is needed.
 */
import http from 'http';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import settings from '../../../config/settings';
import store from '../../../store';
import config from '../../configstore';
import taskRunner from '../../taskrunner';
import CNCEngine, { SERVER_CAPABILITIES } from '../CNCEngine';

jest.mock('../../../lib/logger', () => () => ({
  debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), silly: jest.fn()
}));

const secret = 'test-secret';

let httpServer;
let engine;
let url;
let clients;
let instances;
let openBehaviour;

class FakeController {
  sockets = {};

  opened = false;

  destroyed = false;

  constructor(engineRef, options) {
    this.options = options;
    this.type = 'Grbl';
    this.openCalls = 0;
    instances.push(this);
  }

  open(callback) {
    this.openCalls += 1;
    openBehaviour(this, (err) => {
      if (err) {
        this.destroyed = true;
        callback(err);
        return;
      }
      this.opened = true;
      callback();
    });
  }

  close(callback) {
    this.opened = false;
    callback(null);
  }

  destroy() {
    this.destroyed = true;
  }

  isOpen() {
    return this.opened;
  }

  isClose() {
    return !this.opened;
  }

  addConnection(socket) {
    this.sockets[socket.id] = socket;
    // The replay of a real controller
    socket.emit('serialport:open', { port: this.options.port, controllerType: 'Grbl', inuse: true });
  }

  removeConnection(socket) {
    delete this.sockets[socket.id];
  }

  emit(eventName, ...args) {
    Object.values(this.sockets).forEach(socket => socket.emit(eventName, ...args));
  }

  command(cmd, ...args) {
    const callback = args.find(arg => typeof arg === 'function');
    if (cmd === 'fail:error') {
      callback(new Error('boom'));
    } else if (cmd === 'fail:string') {
      callback('plain text', { success: false });
    } else if (cmd === 'fail:object') {
      callback({ code: 'EFOO', message: 'custom' });
    } else if (cmd === 'ok') {
      callback(null, { fine: true });
    }
  }
}

const token = () => jwt.sign({ id: 'u1', name: 'alice' }, secret);

const newClient = async (options = {}) => {
  const socket = connect(url, { forceNew: true, reconnection: false, auth: { token: token() }, ...options });
  clients.push(socket);
  await new Promise((resolve, reject) => {
    socket.on('startup', resolve);
    socket.on('connect_error', reject);
  });
  return socket;
};

const ask = (socket, event, ...args) => new Promise((resolve) => {
  socket.emit(event, ...args, (...answer) => resolve(answer));
});

const nextEvent = (socket, name) => new Promise(resolve => socket.once(name, (...args) => resolve(args)));

const delayed = (ms) => (controller, done) => setTimeout(done, ms);

beforeEach(async () => {
  clients = [];
  instances = [];
  openBehaviour = (controller, done) => done();
  settings.secret = secret;
  settings.allowRemoteAccess = false;
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  store.clear();
  store.set('controllers', {});

  httpServer = http.createServer();
  engine = new CNCEngine();
  engine.start(httpServer, 'Grbl');
  engine.controllerClass.Grbl = FakeController;
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${httpServer.address().port}`;
});

afterEach(async () => {
  clients.forEach(socket => socket.close());
  engine.stop();
  await new Promise(resolve => httpServer.close(resolve));
  jest.restoreAllMocks();
});

describe('startup', () => {
  test('announces the server capabilities', async () => {
    const socket = connect(url, { forceNew: true, reconnection: false, auth: { token: token() } });
    clients.push(socket);
    const [payload] = await nextEvent(socket, 'startup');
    expect(payload.capabilities).toEqual(SERVER_CAPABILITIES);
    expect(SERVER_CAPABILITIES).toContain('session:resume');
  });
});

describe('open', () => {
  test('acknowledges null, registers the controller and joins the room', async () => {
    const socket = await newClient();
    const [err] = await ask(socket, 'open', '/dev/a', { controllerType: 'Grbl' });
    expect(err).toBeNull();
    expect(store.get(['controllers', '/dev/a'])).toBe(instances[0]);
    expect(await engine.io.in('/dev/a').fetchSockets()).toHaveLength(1);
  });

  test.each([
    ['an Error', () => new Error('Opening /dev/a: Resource busy')],
    ['an Error with a code', () => Object.assign(new Error('nope'), { code: 'EACCES' })],
  ])('a failed open (%s) is acknowledged as {code, message} and leaves nothing registered', async (label, makeError) => {
    openBehaviour = (controller, done) => done(makeError());
    const socket = await newClient();
    const [err] = await ask(socket, 'open', '/dev/a', {});
    expect(err).toEqual({ code: expect.any(String), message: expect.stringMatching(/./) });
    expect(Object.keys(err).sort()).toEqual(['code', 'message']);
    expect(store.get(['controllers', '/dev/a'])).toBeUndefined();
    expect(instances[0].destroyed).toBe(true);

    // The port can be opened again afterwards
    openBehaviour = (controller, done) => done();
    const [again] = await ask(socket, 'open', '/dev/a', {});
    expect(again).toBeNull();
    expect(instances).toHaveLength(2);
  });

  test('a throwing open is acknowledged too', async () => {
    openBehaviour = () => {
      throw new Error('sync failure');
    };
    const socket = await newClient();
    const [err] = await ask(socket, 'open', '/dev/a', {});
    expect(err).toEqual({ code: 'ERR_OPEN', message: 'sync failure' });
    expect(engine.opening.size).toBe(0);
  });

  test('two clients opening the same port at once share one open attempt', async () => {
    openBehaviour = delayed(60);
    const a = await newClient();
    const b = await newClient();
    const [first, second] = await Promise.all([
      ask(a, 'open', '/dev/a', {}),
      ask(b, 'open', '/dev/a', {}),
    ]);
    expect(first[0]).toBeNull();
    expect(second[0]).toBeNull();
    expect(instances).toHaveLength(1);
    expect(instances[0].openCalls).toBe(1);
    expect(await engine.io.in('/dev/a').fetchSockets()).toHaveLength(2);
    expect(engine.opening.size).toBe(0);
  });

  test('when the shared attempt fails every waiting client gets the error', async () => {
    openBehaviour = (controller, done) => setTimeout(() => done(new Error('busy')), 40);
    const a = await newClient();
    const b = await newClient();
    const answers = await Promise.all([ask(a, 'open', '/dev/a', {}), ask(b, 'open', '/dev/a', {})]);
    answers.forEach(([err]) => expect(err).toEqual({ code: 'ERR_OPEN', message: 'busy' }));
    expect(store.get(['controllers', '/dev/a'])).toBeUndefined();
  });

  test('a client that leaves while the port opens is not attached', async () => {
    openBehaviour = delayed(80);
    const a = await newClient();
    const b = await newClient();
    const opened = ask(a, 'open', '/dev/a', {});
    await new Promise(resolve => setTimeout(resolve, 20));
    ask(b, 'open', '/dev/a', {});
    await new Promise(resolve => setTimeout(resolve, 10));
    b.close();
    await opened;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(Object.keys(instances[0].sockets)).toHaveLength(1);
  });

  test('opening an open port attaches and acknowledges', async () => {
    const a = await newClient();
    const b = await newClient();
    await ask(a, 'open', '/dev/a', {});
    const reopened = nextEvent(b, 'serialport:open');
    const [err] = await ask(b, 'open', '/dev/a', {});
    expect(err).toBeNull();
    expect((await reopened)[0]).toMatchObject({ port: '/dev/a' });
    expect(instances).toHaveLength(1);
    expect(instances[0].openCalls).toBe(1);
  });

  test('rejects an unsupported controller type and an invalid port with a ProtocolError', async () => {
    const socket = await newClient();
    expect((await ask(socket, 'open', '/dev/a', { controllerType: 'Nope' }))[0]).toEqual({
      code: 'ENOTSUP', message: 'Not supported controller: Nope'
    });
    expect((await ask(socket, 'open', '', {}))[0]).toMatchObject({ code: 'EINVAL' });
    expect((await ask(socket, 'open', 42, {}))[0]).toMatchObject({ code: 'EINVAL' });
  });

  test('accepts open(port, callback) without options', async () => {
    const socket = await newClient();
    const [err] = await ask(socket, 'open', '/dev/a');
    expect(err).toBeNull();
  });
});

describe('close', () => {
  test('acknowledges null and unregisters the controller', async () => {
    const socket = await newClient();
    await ask(socket, 'open', '/dev/a', {});
    const [err] = await ask(socket, 'close', '/dev/a');
    expect(err).toBeNull();
    expect(store.get(['controllers', '/dev/a'])).toBeUndefined();
    expect(instances[0].destroyed).toBe(true);
  });

  test('an unknown port is ENOPORT, a port that is still opening is EBUSY', async () => {
    const socket = await newClient();
    expect((await ask(socket, 'close', '/dev/none'))[0]).toEqual({ code: 'ENOPORT', message: 'Serial port "/dev/none" not accessible' });

    openBehaviour = delayed(60);
    const opening = ask(socket, 'open', '/dev/a', {});
    await new Promise(resolve => setTimeout(resolve, 10));
    expect((await ask(socket, 'close', '/dev/a'))[0]).toMatchObject({ code: 'EBUSY' });
    await opening;
  });
});

describe('command errors travel as ProtocolError', () => {
  test.each([
    ['fail:error', { code: 'ERR_UNKNOWN', message: 'boom' }, undefined],
    ['fail:string', { code: 'ERR_UNKNOWN', message: 'plain text' }, { success: false }],
    ['fail:object', { code: 'EFOO', message: 'custom' }, undefined],
  ])('%s', async (cmd, expected, payload) => {
    const socket = await newClient();
    await ask(socket, 'open', '/dev/a', {});
    const [err, result] = await ask(socket, 'command', '/dev/a', cmd);
    expect(err).toEqual(expected);
    expect(result).toEqual(payload);
  });

  test('a success keeps its null error and payload', async () => {
    const socket = await newClient();
    await ask(socket, 'open', '/dev/a', {});
    expect(await ask(socket, 'command', '/dev/a', 'ok')).toEqual([null, { fine: true }]);
  });

  test('a command for a port that is not open is answered ENOPORT: ack when there is one, otherwise protocol:error', async () => {
    const socket = await newClient();
    expect((await ask(socket, 'command', '/dev/none', 'ok'))[0]).toMatchObject({ code: 'ENOPORT' });

    const event = nextEvent(socket, 'protocol:error');
    socket.emit('command', '/dev/none', 'homing');
    expect((await event)[0]).toMatchObject({ code: 'ENOPORT' });

    const writeEvent = nextEvent(socket, 'protocol:error');
    socket.emit('write', '/dev/none', 'G0');
    expect((await writeEvent)[0]).toMatchObject({ code: 'ENOPORT' });

    const writelnEvent = nextEvent(socket, 'protocol:error');
    socket.emit('writeln', '/dev/none', 'G0');
    expect((await writelnEvent)[0]).toMatchObject({ code: 'ENOPORT' });
  });

  test('a port name that looks like a store path is just a name', async () => {
    const socket = await newClient();
    expect((await ask(socket, 'command', 'x"].y["z', 'ok'))[0]).toMatchObject({ code: 'ENOPORT' });
    expect((await ask(socket, 'command', undefined, 'ok'))[0]).toMatchObject({ code: 'ENOPORT' });
  });
});

describe('task:error', () => {
  test('arrives as {code, message}, not {}', async () => {
    const socket = await newClient();
    const event = nextEvent(socket, 'task:error');
    taskRunner.emit('error', 'task-1', new Error('spawn failed'));
    expect(await event).toEqual(['task-1', { code: 'ERR_TASK', message: 'spawn failed' }]);
  });
});

describe('session:resume', () => {
  test('attaches a new socket to the open port: replay, room broadcasts, and the lists in the answer', async () => {
    const a = await newClient();
    await ask(a, 'open', '/dev/a', {});

    // A second connection (what a reconnect creates) is attached to nothing
    const b = await newClient();
    const received = [];
    b.on('probe', (...args) => received.push(args));
    instances[0].emit('probe', 1);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(received).toEqual([]);

    const replay = nextEvent(b, 'serialport:open');
    const [err, result] = await ask(b, 'session:resume', { port: '/dev/a' });
    expect(err).toBeNull();
    expect(result).toEqual({ ports: [{ port: '/dev/a', inuse: true }], attached: ['/dev/a'] });
    expect((await replay)[0]).toMatchObject({ port: '/dev/a' });

    const live = nextEvent(b, 'probe');
    instances[0].emit('probe', 2);
    expect(await live).toEqual([2]);
    expect(await engine.io.in('/dev/a').fetchSockets()).toHaveLength(2);
  });

  test('without a port it attaches to every open port; a closed port attaches to nothing', async () => {
    const a = await newClient();
    await ask(a, 'open', '/dev/a', {});
    await ask(a, 'open', '/dev/b', {});
    const b = await newClient();
    const [, all] = await ask(b, 'session:resume');
    expect(all.attached.sort()).toEqual(['/dev/a', '/dev/b']);

    const c = await newClient();
    const [err, none] = await ask(c, 'session:resume', { port: '/dev/gone' });
    expect(err).toBeNull();
    expect(none.attached).toEqual([]);
    expect(none.ports).toHaveLength(2);
  });

  test('resuming twice does not duplicate the attachment; a bad port is EINVAL', async () => {
    const a = await newClient();
    await ask(a, 'open', '/dev/a', {});
    await ask(a, 'session:resume', { port: '/dev/a' });
    await ask(a, 'session:resume', { port: '/dev/a' });
    expect(Object.keys(instances[0].sockets)).toHaveLength(1);
    expect((await ask(a, 'session:resume', { port: 7 }))[0]).toMatchObject({ code: 'EINVAL' });
  });

  test('a real reconnect: the dropped connection is detached, the new one resumes and hears the port again', async () => {
    const socket = connect(url, { forceNew: true, auth: { token: token() }, reconnectionDelay: 20, reconnectionDelayMax: 40 });
    clients.push(socket);
    await nextEvent(socket, 'startup');
    await ask(socket, 'open', '/dev/a', {});
    const firstId = socket.id;
    expect(Object.keys(instances[0].sockets)).toEqual([firstId]);

    // Drop the transport under the client; the Manager reconnects on its own
    const reconnected = new Promise(resolve => socket.io.once('reconnect', resolve));
    socket.io.engine.close();
    await reconnected;
    await nextEvent(socket, 'startup');

    expect(socket.id).not.toBe(firstId);
    expect(Object.keys(instances[0].sockets)).toEqual([]); // the old socket was detached on disconnect
    const [, result] = await ask(socket, 'session:resume', { port: '/dev/a' });
    expect(result.attached).toEqual(['/dev/a']);
    const live = nextEvent(socket, 'probe');
    instances[0].emit('probe', 'again');
    expect(await live).toEqual(['again']);
  });
});
