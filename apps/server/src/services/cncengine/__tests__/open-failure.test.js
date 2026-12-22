/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
/**
 * B16: a serial port that another program holds ("Cannot lock port") with the real GrblController and the
 * real SerialConnection on a stand-in `serialport`. A client that keeps trying (auto-reconnect, page
 * reloads) must neither grow the server nor leave controllers, timers or listeners behind, and the
 * server stays responsive.
 */
import { EventEmitter } from 'events';
import http from 'http';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import settings from '../../../config/settings';
import store from '../../../store';
import config from '../../configstore';
import CNCEngine from '../CNCEngine';

jest.mock('../../../lib/logger', () => () => ({
  debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), silly: jest.fn()
}));

const mockPorts = [];

jest.mock('serialport', () => {
  const { Duplex } = require('stream');
  class SerialPort extends Duplex {
    constructor(options) {
      super();
      this.options = options;
      this.isOpen = false;
      mockPorts.push(this);
    }

    _read() {}

    _write(chunk, encoding, callback) {
      callback();
    }

    open(callback) {
      const err = new Error('Error Resource temporarily unavailable Cannot lock port');
      process.nextTick(() => callback(err));
    }

    close(callback) {
      process.nextTick(() => callback(new Error('Port is not open')));
    }
  }
  SerialPort.list = () => Promise.resolve([]);
  return { SerialPort };
});

const secret = 'test-secret';

let httpServer;
let engine;
let socket;
let intervals;
let realSetInterval;
let realClearInterval;

const request = (event, ...args) => new Promise((resolve) => socket.emit(event, ...args, resolve));

beforeEach(async () => {
  settings.secret = secret;
  settings.allowRemoteAccess = false;
  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => defaultValue);
  mockPorts.length = 0;

  // Outstanding intervals: every controller owns one (the 250 ms poll)
  intervals = new Set();
  realSetInterval = global.setInterval;
  realClearInterval = global.clearInterval;
  global.setInterval = (...args) => {
    const timer = realSetInterval(...args);
    intervals.add(timer);
    return timer;
  };
  global.clearInterval = (timer) => {
    intervals.delete(timer);
    return realClearInterval(timer);
  };

  httpServer = http.createServer();
  engine = new CNCEngine();
  engine.start(httpServer, 'Grbl');
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  socket = connect(`http://127.0.0.1:${httpServer.address().port}`, {
    forceNew: true, reconnection: false, auth: { token: jwt.sign({ id: 'u1', name: 'alice' }, secret) }
  });
  await new Promise(resolve => socket.on('startup', resolve));
  intervals.clear(); // the server's own, not the controllers'
});

afterEach(async () => {
  socket.close();
  engine.stop();
  await new Promise(resolve => httpServer.close(resolve));
  global.setInterval = realSetInterval;
  global.clearInterval = realClearInterval;
  jest.restoreAllMocks();
});

test('repeated opens of a locked port answer EPORTLOCKED and leave nothing behind', async () => {
  const errorEvents = [];
  socket.on('serialport:error', (payload) => errorEvents.push(payload));

  for (let i = 0; i < 150; i++) {
    const err = await request('open', '/dev/ttyACM0', { controllerType: 'Grbl', baudrate: 115200 });
    expect(err).toEqual({ code: 'EPORTLOCKED', message: 'Error Resource temporarily unavailable Cannot lock port' });
  }

  expect(errorEvents).toHaveLength(150);
  expect(errorEvents[0]).toEqual({
    port: '/dev/ttyACM0',
    err: { code: 'EPORTLOCKED', message: 'Error Resource temporarily unavailable Cannot lock port' },
  });
  expect(engine.opening.size).toBe(0);
  expect(store.get('controllers', {})).toEqual({});
  expect(intervals.size).toBe(0);

  // One SerialPort per attempt, each without a listener that keeps the object (or the controller) alive
  expect(mockPorts).toHaveLength(150);
  mockPorts.forEach((port) => expect(EventEmitter.listenerCount(port, 'data')).toBe(0));

  // The server still answers
  const list = new Promise((resolve) => socket.once('serialport:list', resolve));
  socket.emit('list');
  await expect(list).resolves.toEqual([]);
});

test('concurrent opens of a locked port share one attempt and all fail', async () => {
  const answers = await Promise.all([1, 2, 3].map(() => request('open', '/dev/ttyACM0', { controllerType: 'Grbl', baudrate: 115200 })));

  answers.forEach((err) => expect(err.code).toBe('EPORTLOCKED'));
  expect(mockPorts).toHaveLength(1);
  expect(engine.opening.size).toBe(0);
  expect(intervals.size).toBe(0);
});

test('an open without a usable baud rate is answered with EINVAL and creates nothing', async () => {
  const err = await request('open', '/dev/ttyACM0', { controllerType: 'Grbl' });

  expect(err.code).toBe('EINVAL');
  expect(err.message).toMatch(/baudRate/);
  expect(engine.opening.size).toBe(0);
  expect(store.get('controllers', {})).toEqual({});
  expect(intervals.size).toBe(0);
});
