/* eslint-env jest */
/**
 * SerialConnection against the mock binding of serialport: a failed open leaves nothing behind, a port that
 * fails after it was closed (the Pi: a queued write rejected with "Port is not open") never raises an
 * unhandled `error`, and a device that stops reading cannot make the write queue grow without bound.
 */
jest.mock('../logger', () => () => ({
  debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), silly: jest.fn()
}));

// `serialport` is replaced by the same stream class on serialport's mock binding
jest.mock('serialport', () => {
  const { SerialPortMock } = jest.requireActual('serialport/dist/serialport-mock');
  return { SerialPort: SerialPortMock };
});

const { SerialPort } = require('serialport');

const MockBinding = SerialPort.binding;
const SerialConnection = require('../SerialConnection').default;
const { MAX_WRITE_BACKLOG } = require('../SerialConnection');

const PATH = '/dev/ttyMOCK';

const open = (connection) => new Promise((resolve) => connection.open(resolve));

beforeEach(() => {
  MockBinding.reset();
  MockBinding.createPort(PATH, { echo: false, record: true });
});

afterEach(() => {
  MockBinding.reset();
});

describe('failed open', () => {
  it('leaves no port, parser or listener behind and can be retried', async () => {
    const connection = new SerialConnection({ path: '/dev/ttyMISSING' });
    const errors = [];
    connection.on('error', (err) => errors.push(err));

    for (let i = 0; i < 25; i++) {
      // eslint-disable-next-line no-await-in-loop
      const err = await open(connection);
      expect(err).toBeInstanceOf(Error);
      expect(connection.port).toBeNull();
      expect(connection.parser).toBeNull();
      expect(connection.isOpen).toBeFalsy();
    }
    expect(errors).toEqual([]);
    expect(connection.listenerCount('data')).toBe(0);

    // The same object opens a real port afterwards
    connection.settings.path = PATH;
    expect(await open(connection)).toBeNull();
    expect(connection.isOpen).toBe(true);
    connection.close(() => {});
  });
});

describe('a port that fails after close', () => {
  it('keeps an error listener on the stream, so a late stream error is not an uncaught exception', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    const { port } = connection;
    const forwarded = jest.fn();
    connection.on('error', forwarded);

    connection.close(() => {});

    expect(port.listenerCount('error')).toBeGreaterThan(0);
    expect(() => port.emit('error', new Error('Port is not open'))).not.toThrow();
    expect(forwarded).not.toHaveBeenCalled();
  });

  it('does not throw for an error while nobody listens on the connection', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    expect(() => connection.port.emit('error', new Error('boom'))).not.toThrow();
    connection.close(() => {});
  });

  it('forwards an error and a close with `disconnected` of the current port', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    const onError = jest.fn();
    const onClose = jest.fn();
    connection.on('error', onError);
    connection.on('close', onClose);

    const err = Object.assign(new Error('EIO'), { disconnected: true });
    connection.port.emit('error', err);
    connection.port.emit('close', err);

    expect(onError).toHaveBeenCalledWith(err);
    expect(onClose).toHaveBeenCalledWith(err);
    connection.close(() => {});
  });

  it('ignores writes once closed', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    connection.close(() => {});
    expect(connection.write('?')).toBe(false);
  });
});

describe('write backlog', () => {
  it('reports a device that stopped reading instead of queueing without bound', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    // The device never accepts a byte: the stream keeps everything in its queue
    connection.port.port.write = () => new Promise(() => {});
    const onError = jest.fn();
    connection.on('error', onError);

    let accepted = 0;
    for (let i = 0; i < 5000; i++) {
      if (connection.write('?'.repeat(64))) {
        accepted++;
      }
    }

    expect(accepted * 64).toBeLessThanOrEqual(MAX_WRITE_BACKLOG + 64 * 2);
    expect(onError).toHaveBeenCalled();
    expect(onError.mock.calls[0][0].code).toBe('EWRITESTALL');
    expect(connection.port.writableLength).toBeLessThanOrEqual(MAX_WRITE_BACKLOG + 64 * 2);
  });
});

describe('write stall detection (B17.4)', () => {
  it('reports how long the oldest write has been waiting, 0 when the port takes the data', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    expect(connection.writeStallMs()).toBe(0);

    // A device that never accepts a byte: the write stays unresolved
    connection.port.port.write = () => new Promise(() => {});
    connection.write('?');
    const now = Date.now();
    expect(connection.writeStallMs(now + 2500)).toBeGreaterThanOrEqual(2500);
    connection.write('\x85'); // queued behind the stalled write
    expect(connection.pendingWrites).toHaveLength(2);
  });

  it('a write that completes leaves no stall behind', async () => {
    const connection = new SerialConnection({ path: PATH });
    expect(await open(connection)).toBeNull();
    connection.write('?');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(connection.writeStallMs(Date.now() + 10000)).toBe(0);
  });
});
