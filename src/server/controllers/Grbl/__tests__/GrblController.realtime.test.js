/* eslint-env jest */
import { SerialPortMock } from 'serialport';
import SerialConnection from '../../../lib/SerialConnection';
import { createController } from '../../__tests__/helpers/createController';
import GrblController from '../GrblController';

jest.mock('../../../lib/logger', () => {
  const createLogger = () => ({
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    verbose: jest.fn(),
    debug: jest.fn(),
    silly: jest.fn(),
  });
  return {
    __esModule: true,
    default: () => createLogger(),
    getLevel: jest.fn(() => 'info'),
    setLevel: jest.fn(),
  };
});

const PATH = '/dev/mock-grbl';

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

const bytesOf = (text) => [...Buffer.from(text, 'latin1')];

describe('GrblController realtime commands at the serial port', () => {
  let port;
  let controller;

  beforeEach(async () => {
    port = await openMockPort();
    ({ controller } = createController(GrblController));
    clearInterval(controller.queryTimer);
    // The controller's own connection, with its write filter, on the mock port
    const connection = new SerialConnection({ path: PATH, baudRate: 115200, writeFilter: data => data });
    connection.port = port;
    controller.connection = connection;
  });

  afterEach(async () => {
    controller.connection = null;
    controller.destroy();
    if (port.isOpen) {
      await new Promise((resolve) => {
        port.close(resolve);
      });
    }
    SerialPortMock.binding.reset();
  });

  test.each([
    ['?'],
    ['?\n'],
    ['?\r'],
    ['?\r\n'],
  ])('a raw %j status query reaches the port as the single byte 3F', async (data) => {
    controller.write(data);

    expect(await recorded(port)).toEqual([0x3f]);
  });

  test('writeln of a status query sends the single byte 3F', async () => {
    controller.writeln('?');

    expect(await recorded(port)).toEqual([0x3f]);
  });

  test.each([
    ['\x91'],
    ['\x91\n'],
  ])('a raw %j feed override reaches the port as the single byte 91', async (data) => {
    controller.write(data);

    expect(await recorded(port)).toEqual([0x91]);
  });

  test.each([
    ['feedOverride', [10], [0x91]],
    ['spindleOverride', [-1], [0x9d]],
    ['rapidOverride', [25], [0x97]],
    ['statusreport', [], [0x3f]],
    ['feedhold', [], [0x21]],
    ['jogCancel', [], [0x85]],
  ])('the named %s command sends exactly one byte', async (cmd, args, expected) => {
    controller.command(cmd, ...args);

    expect(await recorded(port)).toEqual(expected);
  });

  test('a line keeps its text and line ending', async () => {
    controller.writeln('G0 X1');

    expect(await recorded(port)).toEqual(bytesOf('G0 X1\n'));
  });

  test.each([
    ['?G0\n', 'mixed input'],
    ['?\n\n', 'extra line endings'],
  ])('%j is not a realtime command and goes out as text (%s)', async (data) => {
    controller.write(data);

    expect(await recorded(port)).toEqual([...Buffer.from(data)]);
  });

  test('writeln of a line containing an extended ASCII character adds the line ending', async () => {
    controller.writeln('(\x91)');

    expect(await recorded(port)).toEqual([...Buffer.from('(\x91)\n')]);
  });
});
