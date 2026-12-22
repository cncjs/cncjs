/* eslint-env jest */
/**
 * `open()` contract shared by every controller (PLAN 2.7c F5): the callback runs exactly once, with the
 * error when the port cannot be opened, and a controller whose open failed has destroyed itself.
 * Grbl has its own lifecycle tests; this covers Marlin, Smoothie and TinyG.
 */
import { EventEmitter } from 'events';
import config from '../../services/configstore';
import MarlinController from '../Marlin/MarlinController';
import SmoothieController from '../Smoothie/SmoothieController';
import TinyGController from '../TinyG/TinyGController';
import { createController } from './helpers/createController';

jest.mock('../../lib/logger', () => {
  const levels = ['error', 'warn', 'info', 'verbose', 'debug', 'silly'];
  const log = levels.reduce((acc, level) => {
    acc[level] = jest.fn();
    return acc;
  }, {});
  const factory = () => log;
  factory.levels = levels;
  factory.getLevel = () => 'info';
  factory.setLevel = () => {};
  return factory;
});

class FakeConnection extends EventEmitter {
  isOpen = false;

  writes = [];

  closed = 0;

  pendingOpen = null;

  open(callback) {
    this.pendingOpen = callback;
  }

  finishOpen(err) {
    this.isOpen = !err;
    const callback = this.pendingOpen;
    this.pendingOpen = null;
    return callback(err);
  }

  close(callback) {
    this.closed += 1;
    this.isOpen = false;
    callback && callback();
  }

  write(data) {
    this.writes.push(data);
  }
}

const flush = () => new Promise(resolve => setImmediate(resolve));

describe.each([
  ['Marlin', MarlinController],
  ['Smoothie', SmoothieController],
  ['TinyG', TinyGController],
])('%s open()', (name, Controller) => {
  let controller;
  let connection;
  let socket;

  beforeEach(() => {
    jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => (key === 'events' ? [] : defaultValue));
    ({ controller } = createController(Controller));
    connection = new FakeConnection();
    controller.connection = connection;
    socket = { id: 's1', emit: jest.fn() };
    controller.addConnection(socket);
    socket.emit.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (controller.connection) {
      controller.destroy();
    }
  });

  test('calls back once without an error and announces the port', async () => {
    const callback = jest.fn();
    controller.open(callback);
    expect(callback).not.toHaveBeenCalled();
    expect(controller.opening).toBe(true);

    await connection.finishOpen(null);
    await flush();

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0]).toEqual([]);
    expect(controller.opening).toBe(false);
    expect(socket.emit).toHaveBeenCalledWith('serialport:open', expect.objectContaining({ port: '/dev/null', inuse: true }));
  });

  test('a failed open calls back once with the error, tells the clients {code, message}, and destroys the controller', async () => {
    const callback = jest.fn();
    const error = new Error('Opening /dev/null: Resource busy');
    controller.open(callback);

    await connection.finishOpen(error);
    await flush();

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(error);
    expect(socket.emit).toHaveBeenCalledWith('serialport:error', {
      err: { code: 'ERR_OPEN', message: 'Opening /dev/null: Resource busy' },
      port: '/dev/null'
    });
    // Nothing of the half-open controller is left behind
    expect(controller.opening).toBe(false);
    expect(controller.connection).toBeNull();
    expect(connection.closed).toBe(1);
    expect(connection.listenerCount('data')).toBe(0);
    expect(connection.listenerCount('close')).toBe(0);
    expect(connection.listenerCount('error')).toBe(0);
  });

  test('opening a port that is already open answers without error', () => {
    connection.isOpen = true;
    const callback = jest.fn();
    controller.open(callback);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0]).toEqual([]);
    expect(connection.pendingOpen).toBeNull();
  });

  test('a second open while one is in flight is refused and does not disturb the first', async () => {
    const first = jest.fn();
    const second = jest.fn();
    controller.open(first);
    controller.open(second);

    expect(second).toHaveBeenCalledTimes(1);
    expect(second.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(second.mock.calls[0][0].message).toMatch(/being opened/);

    await connection.finishOpen(null);
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    expect(first.mock.calls[0]).toEqual([]);
  });

  test('a destroyed controller answers instead of throwing', () => {
    controller.destroy();
    const callback = jest.fn();
    controller.open(callback);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});
