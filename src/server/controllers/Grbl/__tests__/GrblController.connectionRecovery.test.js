/* eslint-env jest */
import Controller from '../../../../app/lib/controller/Controller';
import GrblController from '../GrblController';
import { createController } from '../../__tests__/helpers/createController';

jest.mock('../../../lib/logger', () => {
  const createLogger = () => ({
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    verbose: jest.fn(),
    debug: jest.fn(),
    silly: jest.fn(),
  });
  const logger = () => createLogger();
  return {
    __esModule: true,
    default: logger,
    getLevel: jest.fn(() => 'info'),
    setLevel: jest.fn(),
  };
});

// The app controller's socket. Server emits are delivered to it through a bridge.
const createClientSocket = () => {
  const handlers = {};
  return {
    on: (event, fn) => {
      (handlers[event] = handlers[event] || []).push(fn);
    },
    fire: (event, ...args) => (handlers[event] || []).forEach(fn => fn(...args)),
    emit: jest.fn(),
    destroy: jest.fn(),
  };
};

// The server-side view of one Socket.IO connection: forwards controller emits to the client
const createBridge = (id, clientSocket) => ({
  id,
  emit: (event, ...args) => clientSocket.fire(event, ...args),
});

const activeControllers = [];

const setup = () => {
  const { controller: server } = createController(GrblController);
  clearInterval(server.queryTimer);
  server.connection.removeAllListeners = jest.fn();
  server.connection.close = jest.fn((callback) => callback && callback(null));
  activeControllers.push(server);

  const clientSocket = createClientSocket();
  const client = new Controller({ connect: () => clientSocket });
  client.connect('', {});

  return { server, client, clientSocket };
};

describe('GrblController connection recovery with the app controller', () => {
  afterEach(() => {
    while (activeControllers.length > 0) {
      activeControllers.pop().destroy();
    }
  });

  test('a lost port reaches the app controller as serialport:close with lost: true', () => {
    const { server, client, clientSocket } = setup();
    server.addConnection(createBridge('client-1', clientSocket));
    expect(client.port).toBe('/dev/null');

    const onClose = jest.fn();
    client.addListener('serialport:close', onClose);
    server.connectionEventListener.close(new Error('Port disconnected'));

    expect(onClose).toHaveBeenCalledWith({ port: '/dev/null', inuse: false, lost: true });
    expect(client.port).toBe('');
  });

  test('after a socket reconnect, the rejoin attaches the new socket and restores state', () => {
    const { server, client, clientSocket } = setup();
    const firstSocket = createBridge('client-1', clientSocket);
    server.addConnection(firstSocket);

    // The server drops the old socket (e.g. ping timeout while a tablet sleeps)
    server.removeConnection(firstSocket);
    server.state = { status: { activeState: 'Idle' } };

    const onRead = jest.fn();
    client.addListener('serialport:read', onRead);
    server.emit('serialport:read', 'ok');
    expect(onRead).not.toHaveBeenCalled();

    // Socket.IO reconnects: the client asks to open its port again
    clientSocket.fire('reconnect', 1);
    const openCalls = clientSocket.emit.mock.calls.filter(([event]) => event === 'open');
    expect(openCalls.map(([, port]) => port)).toEqual(['/dev/null']);

    // Stand-in for CNCEngine's 'open' handler with an existing, open controller
    const [, , , callback] = openCalls[0];
    server.addConnection(createBridge('client-2', clientSocket));
    callback(null);

    expect(client.port).toBe('/dev/null');
    expect(client.state).toEqual({ status: { activeState: 'Idle' } });

    server.emit('serialport:read', 'ok');
    expect(onRead).toHaveBeenCalledWith('ok');
  });
});
