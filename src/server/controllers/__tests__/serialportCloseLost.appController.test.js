/* eslint-env jest */
import Controller from '../../../app/lib/controller/Controller';
import GrblController from '../Grbl/GrblController';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import { createController } from './helpers/createController';

jest.mock('../../lib/logger', () => {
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
    connected: true,
    destroy: jest.fn(),
  };
};

// The server-side view of one Socket.IO connection: forwards controller emits to the client
const createBridge = (id, clientSocket) => ({
  id,
  emit: (event, ...args) => clientSocket.fire(event, ...args),
});

const activeControllers = [];

const setup = (ControllerClass) => {
  const { controller: server } = createController(ControllerClass);
  clearInterval(server.queryTimer);
  server.connection.removeAllListeners = jest.fn();
  server.connection.close = jest.fn((callback) => callback && callback(null));
  activeControllers.push(server);

  const clientSocket = createClientSocket();
  const client = new Controller({ connect: () => clientSocket });
  client.connect('', {});

  return { server, client, clientSocket };
};

describe.each([
  ['Grbl', GrblController],
  ['Marlin', MarlinController],
  ['Smoothie', SmoothieController],
  ['TinyG', TinyGController],
])('%s lost port with the app controller', (name, ControllerClass) => {
  afterEach(() => {
    while (activeControllers.length > 0) {
      activeControllers.pop().destroy();
    }
  });

  test('a lost port reaches the app controller as serialport:close with lost: true', () => {
    const { server, client, clientSocket } = setup(ControllerClass);
    server.addConnection(createBridge('client-1', clientSocket));
    expect(client.port).toBe('/dev/null');

    const onClose = jest.fn();
    client.addListener('serialport:close', onClose);
    server.connectionEventListener.close(new Error('Port disconnected'));

    expect(onClose).toHaveBeenCalledWith({ port: '/dev/null', inuse: false, lost: true });
    expect(client.port).toBe('');
  });

  test('a requested close reaches the app controller with lost: false', () => {
    const { server, client, clientSocket } = setup(ControllerClass);
    server.addConnection(createBridge('client-1', clientSocket));

    const onClose = jest.fn();
    client.addListener('serialport:close', onClose);
    server.close(() => {});

    expect(onClose).toHaveBeenCalledWith({ port: '/dev/null', inuse: false, lost: false });
    expect(client.port).toBe('');
  });
});
