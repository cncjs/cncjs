/* eslint-env jest */
import { SerialPortMock } from 'serialport';
import SerialConnection from '../SerialConnection';

const PATH = '/dev/mock-serial-connection';

// Opens a mock serial port that records every byte written to it
const openMockPort = () => new Promise((resolve, reject) => {
  SerialPortMock.binding.createPort(PATH, { echo: false, record: true });
  const port = new SerialPortMock({ path: PATH, baudRate: 115200 }, (err) => {
    if (err) {
      reject(err);
      return;
    }
    resolve(port);
  });
});

// Resolves with the bytes the binding received once pending writes are done
const recorded = (port) => new Promise((resolve, reject) => {
  port.drain((err) => {
    if (err) {
      reject(err);
      return;
    }
    resolve([...port.port.recording]);
  });
});

describe('SerialConnection', () => {
  let port;

  beforeEach(async () => {
    port = await openMockPort();
  });

  afterEach(async () => {
    if (port.isOpen) {
      await new Promise((resolve) => {
        port.close(resolve);
      });
    }
    SerialPortMock.binding.reset();
  });

  const connect = (options = {}) => {
    const connection = new SerialConnection({ path: PATH, baudRate: 115200, ...options });
    connection.port = port;
    return connection;
  };

  test('writeBytes sends each byte as it is', async () => {
    const connection = connect();

    connection.writeBytes([0x91]);

    expect(await recorded(port)).toEqual([0x91]);
  });

  test('write encodes a string as UTF-8, so an extended ASCII character takes two bytes', async () => {
    const connection = connect();

    connection.write('\x91');

    expect(await recorded(port)).toEqual([0xc2, 0x91]);
  });

  test('writeBytes bypasses the text write filter', async () => {
    const writeFilter = jest.fn(data => data);
    const connection = connect({ writeFilter });

    connection.writeBytes([0x3f]);
    connection.write('G0 X1\n');

    expect(await recorded(port)).toEqual([...Buffer.from('?G0 X1\n')]);
    expect(writeFilter).toHaveBeenCalledTimes(1);
    expect(writeFilter).toHaveBeenCalledWith('G0 X1\n', undefined);
  });

  test('writeBytes does nothing without a port', () => {
    const connection = new SerialConnection({ path: PATH, baudRate: 115200 });

    expect(() => connection.writeBytes([0x3f])).not.toThrow();
  });
});
