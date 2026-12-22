/* eslint-env jest */
import {
  AUTO_RECONNECT_KEY,
  DEFAULT_BAUDRATE,
  LAST_BAUDRATE_KEY,
  LAST_PORT_KEY,
  TabletConnection,
  type ConnectionController,
} from '../connection';
import { createMemoryStorage } from '../storage';

const setup = (initial: Record<string, string> = {}, isOpen = false) => {
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};
  const controller = {
    listPorts: jest.fn(),
    openPort: jest.fn(),
    closePort: jest.fn(),
    addListener: jest.fn((name: string, fn: (...args: any[]) => void) => {
      (listeners[name] = listeners[name] || []).push(fn);
      return true;
    }),
    removeListener: jest.fn(),
  };
  const machine = { getState: () => ({ connection: { isOpen, port: isOpen ? '/dev/ttyUSB0' : '' } }) };
  const storage = createMemoryStorage(initial);
  const connection = new TabletConnection(controller as unknown as ConnectionController, machine, storage);
  const emit = (name: string, ...args: unknown[]) => (listeners[name] || []).forEach((fn) => fn(...args));
  return { connection, controller, storage, emit };
};

const ports = [{ port: '/dev/ttyUSB0', inuse: false }, { port: '/dev/ttyUSB1', inuse: true }];

describe('TabletConnection', () => {
  beforeEach(() => jest.useFakeTimers());

  afterEach(() => jest.useRealTimers());

  it('lists ports on start and defaults to 115200', () => {
    const { connection, controller, emit } = setup();
    connection.start();
    expect(controller.listPorts).toHaveBeenCalledTimes(1);
    expect(connection.getState().loading).toBe(true);
    emit('serialport:list', ports);
    expect(connection.getState().ports).toEqual(ports);
    expect(connection.getState().loading).toBe(false);
    expect(connection.getState().baudrate).toBe(DEFAULT_BAUDRATE);
  });

  it('opens the selected port as Grbl and remembers it', () => {
    const { connection, controller, storage, emit } = setup();
    connection.start();
    emit('serialport:list', ports);
    connection.selectPort('/dev/ttyUSB0');
    connection.setBaudrate(250000);
    connection.open();
    expect(controller.openPort).toHaveBeenCalledWith('/dev/ttyUSB0', { controllerType: 'Grbl', baudrate: 250000 }, expect.any(Function));
    emit('serialport:open', { port: '/dev/ttyUSB0', baudrate: 250000 });
    expect(storage.getItem(LAST_PORT_KEY)).toBe('/dev/ttyUSB0');
    expect(storage.getItem(LAST_BAUDRATE_KEY)).toBe('250000');
    expect(storage.getItem(AUTO_RECONNECT_KEY)).toBe('1');
    expect(connection.getState().connecting).toBe(false);
  });

  it('does nothing on open without a selected port', () => {
    const { connection, controller } = setup();
    connection.start();
    connection.open();
    expect(controller.openPort).not.toHaveBeenCalled();
  });

  it('reports a failed open and the failing port', () => {
    const { connection, controller, emit } = setup();
    connection.start();
    emit('serialport:list', ports);
    connection.selectPort('/dev/ttyUSB0');
    connection.open();
    emit('serialport:error', { port: '/dev/ttyUSB0' });
    expect(connection.getState().error).toBe('/dev/ttyUSB0');
    expect(connection.getState().connecting).toBe(false);
    const ack = controller.openPort.mock.calls[0][2];
    ack(new Error('x'));
    expect(connection.getState().error).toBe('/dev/ttyUSB0');
  });

  it('keeps the error code of a port that another program holds, from the event and from the ack', () => {
    const { connection, controller, emit } = setup();
    connection.start();
    emit('serialport:list', ports);
    connection.selectPort('/dev/ttyUSB0');
    connection.open();
    expect(connection.getState().errorCode).toBeNull();

    const locked = { code: 'EPORTLOCKED', message: 'Cannot lock port' };
    emit('serialport:error', { port: '/dev/ttyUSB0', err: locked });
    expect(connection.getState().errorCode).toBe('EPORTLOCKED');
    // The acknowledgement of the same failed open arrives right after and must not lose the code
    controller.openPort.mock.calls[0][2](locked);
    expect(connection.getState()).toMatchObject({ error: '/dev/ttyUSB0', errorCode: 'EPORTLOCKED', connecting: false });

    // A new attempt starts clean
    connection.open();
    expect(connection.getState()).toMatchObject({ error: null, errorCode: null, connecting: true });
  });

  it('re-opens the last port once after the first list when auto-reconnect is on', () => {
    const { connection, controller, emit } = setup({ [LAST_PORT_KEY]: '/dev/ttyUSB0', [LAST_BAUDRATE_KEY]: '57600', [AUTO_RECONNECT_KEY]: '1' });
    connection.start();
    emit('serialport:list', ports);
    expect(controller.openPort).toHaveBeenCalledWith('/dev/ttyUSB0', { controllerType: 'Grbl', baudrate: 57600 }, expect.any(Function));
    emit('serialport:list', ports);
    expect(controller.openPort).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['auto-reconnect is off', { [LAST_PORT_KEY]: '/dev/ttyUSB0', [AUTO_RECONNECT_KEY]: '0' }, ports, false],
    ['the last port is gone', { [LAST_PORT_KEY]: '/dev/ttyACM0', [AUTO_RECONNECT_KEY]: '1' }, ports, false],
    ['nothing was remembered', {}, ports, false],
    ['the port is already open', { [LAST_PORT_KEY]: '/dev/ttyUSB0', [AUTO_RECONNECT_KEY]: '1' }, ports, true],
  ])('does not auto-reconnect when %s', (_name, initial, list, alreadyOpen) => {
    const { connection, controller, emit } = setup(initial as Record<string, string>, alreadyOpen);
    connection.start();
    emit('serialport:list', list);
    expect(controller.openPort).not.toHaveBeenCalled();
  });

  it('re-opens a port the server already holds open (attaches to the running controller)', () => {
    const { connection, controller, emit } = setup({ [LAST_PORT_KEY]: '/dev/ttyUSB1', [AUTO_RECONNECT_KEY]: '1' });
    connection.start();
    emit('serialport:list', ports); // ttyUSB1 is inuse
    expect(controller.openPort).toHaveBeenCalledTimes(1);
    expect(controller.openPort.mock.calls[0][0]).toBe('/dev/ttyUSB1');
  });

  it('close turns auto-reconnect off and closes the open port', () => {
    const { connection, controller, storage } = setup({ [AUTO_RECONNECT_KEY]: '1' }, true);
    connection.close();
    expect(controller.closePort).toHaveBeenCalledWith('/dev/ttyUSB0');
    expect(storage.getItem(AUTO_RECONNECT_KEY)).toBe('0');
  });

  it('gives up the loading spinner when the server never answers', () => {
    const { connection } = setup();
    connection.start();
    expect(connection.getState().loading).toBe(true);
    jest.advanceTimersByTime(5001);
    expect(connection.getState().loading).toBe(false);
  });

  it('removes its listeners on stop', () => {
    const { connection, controller } = setup();
    connection.start();
    connection.stop();
    expect(controller.removeListener).toHaveBeenCalledTimes(4);
  });
});
