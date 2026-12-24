/* eslint-env jest */
/* eslint-disable max-classes-per-file */
import http from 'http';
import { SerialPort } from 'serialport';
import ioClient from 'socket.io-client';
import AppController from '../../../../app/lib/controller/Controller';
import { TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS } from '../../../controllers/constants';
import GrblController from '../../../controllers/Grbl/GrblController';
import store from '../../../store';
import config from '../../configstore';
import CNCEngine from '../CNCEngine';

jest.mock('serialport', () => {
  const { EventEmitter } = require('events');

  class MockSerialPort extends EventEmitter {
    static instances = [];
    static list = jest.fn().mockResolvedValue([]);

    constructor(settings) {
      super();
      this.settings = settings;
      this.isOpen = false;
      this.write = jest.fn();
      this.close = jest.fn(callback => {
        process.nextTick(() => {
          if (!this.isOpen) {
            callback(new Error('Port is not open'));
            return;
          }
          this.isOpen = false;
          this.emit('close', null);
          callback(null);
        });
      });
      MockSerialPort.instances.push(this);
    }

    pipe(parser) {
      this.parser = parser;
      return parser;
    }

    open(callback) {
      process.nextTick(() => {
        this.isOpen = true;
        this.emit('open');
        callback(null);
      });
    }
  }

  return { SerialPort: MockSerialPort };
});
jest.mock('socketio-jwt', () => ({
  authorize: () => (socket, next) => next(),
}));
jest.mock('../../../access-control', () => ({
  authorizeIPAddress: () => Promise.resolve(),
  validateUser: () => Promise.resolve(),
}));
jest.mock('../../../lib/logger', () => () => ({
  debug: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  silly: jest.fn(),
  verbose: jest.fn(),
  warn: jest.fn(),
}));
jest.mock('../../configstore', () => ({
  __esModule: true,
  default: {
    get: jest.fn((key, defaultValue) => defaultValue),
    on: jest.fn(),
    removeListener: jest.fn(),
  },
}));
jest.mock('../../monitor', () => ({
  __esModule: true,
  default: { on: jest.fn(), removeListener: jest.fn() },
}));
jest.mock('../../taskrunner', () => ({
  __esModule: true,
  default: { on: jest.fn(), removeListener: jest.fn(), run: jest.fn() },
}));

const PORT = '/virtual/tty-test';
const KEY = `controllers["${PORT}"]`;
let client;
let engine;
let server;
let controllers;
let appController;

const trackControllers = (type, Controller) => {
  class TrackedController extends Controller {
    constructor(...args) {
      super(...args);
      controllers.push({
        controller: this,
      });
    }
  }
  engine.controllerClass[type] = TrackedController;
};

const requestOpen = (type = 'Grbl') => new Promise(resolve => {
  client.emit('open', PORT, { controllerType: type, baudrate: 115200 }, resolve);
});

const connectAppController = () => new Promise((resolve, reject) => {
  appController = new AppController(ioClient);
  appController.addListener('connect_error', reject);
  appController.connect(`http://127.0.0.1:${server.address().port}`, {
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
  }, err => {
    if (err) {
      reject(err);
      return;
    }
    resolve(appController);
  });
});

const disconnectTransport = async (app) => {
  const socket = app.socket;
  const serverSocket = engine.sockets.find(item => item.id === socket.id);
  const disconnected = Promise.all([
    new Promise(resolve => {
      socket.once('disconnect', resolve);
    }),
    new Promise(resolve => {
      serverSocket.once('disconnect', resolve);
    }),
  ]);
  socket.io.engine.close();
  await disconnected;
};

const reconnectAndWaitForAttach = socket => new Promise(resolve => {
  const emit = socket.emit;
  jest.spyOn(socket, 'emit').mockImplementation(function (event, ...args) {
    if (event === 'attach') {
      const [port, callback] = args;
      return emit.call(this, event, port, err => {
        callback(err);
        resolve(err);
      });
    }
    return emit.call(this, event, ...args);
  });
  socket.connect();
});

const waitForEvent = (socket, event, matches) => new Promise(resolve => {
  const listener = (...args) => {
    if (matches(...args)) {
      socket.removeListener(event, listener);
      resolve(args);
    }
  };
  socket.on(event, listener);
});

beforeEach(async () => {
  store.clear();
  appController = null;
  controllers = [];
  SerialPort.instances = [];
  server = http.createServer();
  engine = new CNCEngine();
  engine.start(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  await new Promise((resolve, reject) => {
    client = ioClient(`http://127.0.0.1:${server.address().port}`, {
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
    });
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
});

afterEach(async () => {
  const closed = server && server.listening
    ? new Promise(resolve => {
      server.once('close', resolve);
    })
    : Promise.resolve();
  if (appController) {
    appController.disconnect();
    appController = null;
  }
  if (client) {
    client.disconnect();
    client = null;
  }
  if (engine) {
    engine.stop();
  }
  await closed;
  controllers.forEach(({ controller }) => {
    if (controller.connection) {
      controller.connection.removeAllListeners();
      if (controller.connection.port) {
        controller.connection.close(() => {});
      }
    }
    controller.destroy();
  });
  store.clear();
});

test('socket reconnect restores controller snapshots without reopening the port', async () => {
  trackControllers('Grbl', GrblController);
  const serialOpen = jest.spyOn(SerialPort.prototype, 'open');

  try {
    const app = await connectAppController();
    expect(await new Promise(resolve => {
      app.openPort(PORT, { controllerType: 'Grbl', baudrate: 115200 }, resolve);
    })).toBeNull();

    const { controller } = controllers[0];
    const port = SerialPort.instances[0];
    const context = { source: 'test' };
    expect(await new Promise(resolve => {
      app.command('gcode:load', 'part.gcode', 'G0 X1', context, resolve);
    })).toBeNull();
    expect(await new Promise(resolve => {
      client.emit('attach', PORT, resolve);
    })).toBeNull();

    const close = jest.fn();
    app.addListener('serialport:close', close);
    const socket = app.socket;
    const write = jest.spyOn(controller, 'write');
    const writeln = jest.spyOn(controller, 'writeln');
    const attemptCommands = tag => {
      app.command('gcode', `G0 ${tag}`);
      app.write(`${tag}-write`);
      app.writeln(`${tag}-writeln`);
    };
    const connectionStatuses = [];
    app.addListener('connection:status', () => {
      connectionStatuses.push(app.connectionStatus);
    });

    await disconnectTransport(app);
    expect(app.connectionStatus).toBe('restoring');
    expect(controller.isOpen()).toBe(true);
    const offlineCallback = jest.fn();
    app.command('statusreport', offlineCallback);
    attemptCommands('offline');
    expect(offlineCallback).toHaveBeenCalledWith(expect.any(Error));

    const stateUpdate = waitForEvent(client, 'controller:state', (type, state) => (
      type === 'Grbl' && state.status.mpos.x === '5.529'
    ));
    const settingsUpdate = waitForEvent(client, 'controller:settings', (type, settings) => (
      type === 'Grbl' && settings.settings.$13 === '1'
    ));
    port.parser.write('$13=1\n<Idle,MPos:5.529,0.560,7.000,WPos:1.529,-5.440,-0.000>\n');
    await Promise.all([stateUpdate, settingsUpdate]);
    write.mockClear();
    writeln.mockClear();

    const snapshots = {};
    app.addListener('connect', () => attemptCommands('pending'));
    app.addListener('serialport:open', payload => {
      snapshots.open = payload;
      snapshots.statusOnOpen = app.connectionStatus;
      attemptCommands('replay');
    });
    app.addListener('controller:settings', (...args) => {
      snapshots.settings = args;
    });
    app.addListener('controller:state', (...args) => {
      snapshots.state = args;
    });
    app.addListener('feeder:status', status => {
      snapshots.feeder = status;
    });
    app.addListener('sender:status', status => {
      snapshots.sender = status;
    });
    app.addListener('gcode:load', (...args) => {
      snapshots.gcode = args;
    });
    app.addListener('workflow:state', state => {
      snapshots.workflow = state;
    });

    expect(await reconnectAndWaitForAttach(socket)).toBeNull();
    const emit = socket.emit;
    expect(app.connected).toBe(true);
    expect(emit.mock.calls.filter(([event]) => event === 'open')).toEqual([]);

    const serverSocket = engine.sockets.find(item => item.id === app.socket.id);
    expect(controller.sockets[serverSocket.id]).toBe(serverSocket);
    expect(serverSocket.rooms[PORT]).toBeTruthy();
    expect(app.port).toBe(PORT);
    expect(app.connectionStatus).toBe('connected');
    expect(snapshots.statusOnOpen).toBe('restoring');
    expect(connectionStatuses).toEqual(['restoring', 'connected']);
    expect(app.type).toBe('Grbl');
    expect(app.state.status.mpos.x).toBe('5.529');
    expect(app.settings.settings.$13).toBe('1');
    expect(snapshots.open).toEqual({
      port: PORT,
      baudrate: 115200,
      controllerType: 'Grbl',
      inuse: true,
    });
    expect(snapshots.settings).toEqual(['Grbl', controller.settings]);
    expect(snapshots.state).toEqual(['Grbl', controller.state]);
    expect(snapshots.feeder).toBeDefined();
    expect(snapshots.sender).toMatchObject({ name: 'part.gcode' });
    expect(snapshots.gcode).toEqual(['part.gcode', controller.sender.state.gcode, context]);
    expect(snapshots.workflow).toBe('idle');
    expect(close).not.toHaveBeenCalled();
    expect(emit.mock.calls.filter(([event]) => ['command', 'write', 'writeln'].includes(event))).toEqual([]);
    expect(emit.mock.calls.filter(([event]) => event === 'attach')).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    expect(writeln).not.toHaveBeenCalled();
    expect(controllers).toHaveLength(1);
    expect(SerialPort.instances).toHaveLength(1);
    expect(serialOpen).toHaveBeenCalledTimes(1);
    expect(port.close).not.toHaveBeenCalled();

    app.write('online-write');
    app.writeln('online-line');
    expect(await new Promise(resolve => {
      app.command('gcode:load', 'next.gcode', 'G0 X2', {}, resolve);
    })).toBeNull();
    expect(write.mock.calls.map(([data]) => data)).toEqual(['online-write', 'online-line\n']);
    expect(writeln.mock.calls.map(([data]) => data)).toEqual(['online-line']);
  } finally {
    serialOpen.mockRestore();
  }
});

test('attach clears G-code unloaded by another client during transport loss', async () => {
  trackControllers('Grbl', GrblController);
  const app = await connectAppController();
  let displayedFile = '';
  app.addListener('gcode:load', name => {
    displayedFile = name;
  });
  app.addListener('gcode:unload', () => {
    displayedFile = '';
  });
  expect(await new Promise(resolve => {
    app.openPort(PORT, { controllerType: 'Grbl', baudrate: 115200 }, resolve);
  })).toBeNull();
  expect(await new Promise(resolve => {
    app.command('gcode:load', 'part.gcode', 'G0 X1', {}, resolve);
  })).toBeNull();
  expect(displayedFile).toBe('part.gcode');
  expect(await new Promise(resolve => {
    client.emit('attach', PORT, resolve);
  })).toBeNull();

  await disconnectTransport(app);
  const unloaded = new Promise(resolve => {
    client.once('gcode:unload', resolve);
  });
  client.emit('command', PORT, 'gcode:unload');
  await unloaded;
  expect(displayedFile).toBe('part.gcode');

  expect(await reconnectAndWaitForAttach(app.socket)).toBeNull();
  expect(displayedFile).toBe('');
});

test('a manual close during socket reattachment does not reopen or send machine commands', async () => {
  trackControllers('Grbl', GrblController);
  const app = await connectAppController();
  expect(await new Promise(resolve => {
    app.openPort(PORT, { controllerType: 'Grbl', baudrate: 115200 }, resolve);
  })).toBeNull();
  const serial = SerialPort.instances[0];
  const write = jest.spyOn(serial, 'write');
  await disconnectTransport(app);

  const closeFinished = new Promise(resolve => {
    app.addListener('connect', () => {
      app.closePort(PORT, resolve);
      app.write('must-not-send');
    });
  });
  app.socket.connect();
  expect(await closeFinished).toBeNull();
  expect(app.port).toBe('');
  expect(store.get(KEY)).toBeUndefined();
  expect(serial.close).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  expect(SerialPort.instances).toHaveLength(1);
});

test('rejects attach while the existing serial port is closing', async () => {
  trackControllers('Grbl', GrblController);
  const serialOpen = jest.spyOn(SerialPort.prototype, 'open');
  let contender;
  let finishClose;
  let closeFinished;

  try {
    expect(await requestOpen()).toBeNull();
    const { controller } = controllers[0];
    const port = SerialPort.instances[0];
    const addConnection = jest.spyOn(controller, 'addConnection');
    contender = ioClient(`http://127.0.0.1:${server.address().port}`, {
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
    });
    await new Promise((resolve, reject) => {
      contender.once('connect', resolve);
      contender.once('connect_error', reject);
    });
    const contenderSocket = engine.sockets.find(item => item.id === contender.id);
    const opens = jest.fn();
    const closes = jest.fn();
    contender.on('serialport:open', opens);
    contender.on('serialport:close', closes);

    const originalClose = port.close.getMockImplementation();
    const closeStarted = new Promise(resolve => {
      port.close.mockImplementationOnce(callback => {
        finishClose = () => {
          finishClose = null;
          originalClose(callback);
        };
        resolve();
      });
    });
    closeFinished = new Promise(resolve => {
      client.emit('close', PORT, resolve);
    });
    await closeStarted;

    expect(controller.isOpen()).toBeFalsy();
    expect(store.get(KEY)).toBe(controller);
    expect(await new Promise(resolve => {
      contender.emit('attach', PORT, resolve);
    })).toBeTruthy();
    expect(addConnection).not.toHaveBeenCalled();
    expect(controller.sockets[contenderSocket.id]).toBeUndefined();
    expect(contenderSocket.rooms[PORT]).toBeUndefined();
    expect(opens).not.toHaveBeenCalled();
    expect(closes).not.toHaveBeenCalled();
    expect(controllers).toHaveLength(1);
    expect(SerialPort.instances).toHaveLength(1);
    expect(serialOpen).toHaveBeenCalledTimes(1);
  } finally {
    if (finishClose) {
      finishClose();
    }
    if (closeFinished) {
      await closeFinished;
    }
    if (contender) {
      contender.disconnect();
    }
    serialOpen.mockRestore();
  }
});

test('rejects attach for a missing controller without constructing or opening a port', async () => {
  trackControllers('Grbl', GrblController);
  const serialOpen = jest.spyOn(SerialPort.prototype, 'open');
  const opens = jest.fn();
  const closes = jest.fn();
  client.on('serialport:open', opens);
  client.on('serialport:close', closes);

  try {
    expect(await new Promise(resolve => {
      client.emit('attach', PORT, resolve);
    })).toBeTruthy();
    const socket = engine.sockets.find(item => item.id === client.id);
    expect(socket.rooms[PORT]).toBeUndefined();
    expect(store.get(KEY)).toBeUndefined();
    expect(controllers).toEqual([]);
    expect(SerialPort.instances).toEqual([]);
    expect(serialOpen).not.toHaveBeenCalled();
    expect(opens).not.toHaveBeenCalled();
    expect(closes).not.toHaveBeenCalled();
  } finally {
    serialOpen.mockRestore();
  }
});

test.each([null, 0, {}, [], '', '__proto__', 'constructor', 'toString'])(
  'rejects malformed or unknown attach port %j without opening a controller',
  async port => {
    const err = await new Promise(resolve => {
      client.emit('attach', port, resolve);
    });

    expect(err).toBeTruthy();
    expect(controllers).toEqual([]);
    expect(SerialPort.instances).toEqual([]);
    expect(client.connected).toBe(true);
  }
);

test('does not reopen a serial port lost while the app transport is disconnected', async () => {
  trackControllers('Grbl', GrblController);
  const serialOpen = jest.spyOn(SerialPort.prototype, 'open');

  try {
    const app = await connectAppController();
    expect(await new Promise(resolve => {
      app.openPort(PORT, { controllerType: 'Grbl', baudrate: 115200 }, resolve);
    })).toBeNull();
    const port = SerialPort.instances[0];
    const close = jest.fn();
    const wireClose = jest.fn();
    app.addListener('serialport:close', close);
    app.socket.on('serialport:close', wireClose);
    const attemptCommands = tag => {
      app.command('gcode', `G0 ${tag}`);
      app.write(`${tag}-write`);
      app.writeln(`${tag}-writeln`);
    };

    SerialPort.list.mockClear();
    await disconnectTransport(app);
    attemptCommands('offline');
    port.isOpen = false;
    port.emit('close', new Error('Serial port disconnected'));
    expect(store.get(KEY)).toBeUndefined();

    app.addListener('connect', () => attemptCommands('pending'));
    expect(await reconnectAndWaitForAttach(app.socket)).toBeTruthy();
    const emit = app.socket.emit;
    attemptCommands('unattached');

    expect(app.connected).toBe(true);
    expect(app.port).toBe('');
    expect(app.type).toBe('');
    expect(app.state).toEqual({});
    expect(app.settings).toEqual({});
    expect(app.workflow.state).toBe('idle');
    expect(close).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith({ port: PORT });
    expect(wireClose).not.toHaveBeenCalled();
    expect(emit.mock.calls.filter(([event]) => event === 'attach')).toHaveLength(1);
    expect(emit.mock.calls.filter(([event]) => ['open', 'command', 'write', 'writeln'].includes(event))).toEqual([]);
    expect(controllers).toHaveLength(1);
    expect(SerialPort.instances).toHaveLength(1);
    expect(serialOpen).toHaveBeenCalledTimes(1);
    expect(SerialPort.list).not.toHaveBeenCalled();
  } finally {
    serialOpen.mockRestore();
  }
});

const connectAttachedClient = async () => {
  const other = ioClient(`http://127.0.0.1:${server.address().port}`, {
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
  });
  await new Promise((resolve, reject) => {
    other.once('connect', resolve);
    other.once('connect_error', reject);
  });
  expect(await new Promise(resolve => {
    other.emit('attach', PORT, resolve);
  })).toBeNull();
  return other;
};

test('a refused client request goes only to its requester and is acknowledged once', async () => {
  trackControllers('Grbl', GrblController);
  expect(await requestOpen()).toBeNull();
  const { controller } = controllers[0];
  const port = SerialPort.instances[0];
  const other = await connectAttachedClient();

  try {
    expect(await new Promise(resolve => {
      client.emit('command', PORT, 'gcode:load', 'a.gcode', 'G0 X1\nG0 X2', {}, resolve);
    })).toBeNull();
    client.emit('command', PORT, 'gcode:start');

    const reads = [];
    const otherReads = [];
    client.on('serialport:read', data => reads.push(data));
    other.on('serialport:read', data => otherReads.push(data));
    port.write.mockClear();

    const lineAck = jest.fn();
    await new Promise(resolve => {
      client.emit('writeln', PORT, 'M5', {}, (...args) => {
        lineAck(...args);
        resolve();
      });
    });
    const loadAck = jest.fn();
    await new Promise(resolve => {
      client.emit('command', PORT, 'gcode:load', 'b.gcode', 'G0 Y1', {}, (...args) => {
        loadAck(...args);
        resolve();
      });
    });
    // A round trip on the other client: anything sent to it before has arrived
    expect(await new Promise(resolve => {
      other.emit('attach', PORT, resolve);
    })).toBeNull();

    expect(controller.workflow.state).toBe('running');
    expect(lineAck).toHaveBeenCalledTimes(1);
    expect(lineAck.mock.calls[0][0].message).toMatch(/^Refused writeln "M5": a program is running/);
    expect(loadAck).toHaveBeenCalledTimes(1);
    expect(loadAck.mock.calls[0][0].message).toMatch(/^Refused command "gcode:load": a program is active/);
    expect(reads).toEqual(expect.arrayContaining([lineAck.mock.calls[0][0].message, loadAck.mock.calls[0][0].message]));
    expect(otherReads.filter(data => data.startsWith('Refused'))).toEqual([]);
    expect(port.write.mock.calls.map(([data]) => String(data))).not.toContain('M5\n');
    expect(controller.sender.state.name).toBe('a.gcode');
  } finally {
    other.disconnect();
  }
});

test('an empty line refused during a job is acknowledged but not shown in the Console', async () => {
  trackControllers('Grbl', GrblController);
  expect(await requestOpen()).toBeNull();
  const { controller } = controllers[0];
  const port = SerialPort.instances[0];

  expect(await new Promise(resolve => {
    client.emit('command', PORT, 'gcode:load', 'a.gcode', 'G0 X1\nG0 X2', {}, resolve);
  })).toBeNull();
  client.emit('command', PORT, 'gcode:start');

  const reads = [];
  client.on('serialport:read', data => reads.push(data));
  port.write.mockClear();

  // Enter on an empty Console line writes a lone line ending
  const blankAck = jest.fn();
  await new Promise(resolve => {
    client.emit('write', PORT, '\r', {}, (...args) => {
      blankAck(...args);
      resolve();
    });
  });
  const lineAck = jest.fn();
  await new Promise(resolve => {
    client.emit('write', PORT, 'G0 X5\r', {}, (...args) => {
      lineAck(...args);
      resolve();
    });
  });

  expect(controller.workflow.state).toBe('running');
  expect(blankAck.mock.calls[0][0].message).toMatch(/^Refused write "\\r": a program is running/);
  expect(lineAck.mock.calls[0][0].message).toMatch(/^Refused write "G0 X5\\r": a program is running/);
  expect(reads.filter(data => data.startsWith('Refused'))).toEqual([lineAck.mock.calls[0][0].message]);
  expect(port.write.mock.calls.map(([data]) => String(data))).not.toContain('\r');
});

test('write and writeln accept an acknowledgement callback without a context', async () => {
  trackControllers('Grbl', GrblController);
  expect(await requestOpen()).toBeNull();
  const { controller } = controllers[0];
  const write = jest.spyOn(controller, 'write');
  const writeln = jest.spyOn(controller, 'writeln');

  expect(await new Promise(resolve => {
    client.emit('write', PORT, 'G0 X1\n', resolve);
  })).toBeNull();
  expect(await new Promise(resolve => {
    client.emit('writeln', PORT, 'G0 X2', resolve);
  })).toBeNull();

  expect(write).toHaveBeenCalledWith('G0 X1\n', {});
  expect(writeln).toHaveBeenCalledWith('G0 X2', {});
});

// A round trip on a client: whatever it sent before has been handled, and whatever the server sent it
// before has arrived
const roundTrip = (socket) => new Promise(resolve => {
  socket.emit('attach', PORT, resolve);
});

const useConfig = (values) => {
  config.get.mockImplementation((key, defaultValue) => ((key in values) ? values[key] : defaultValue));
};

const GRBL_IDLE = '<Idle|MPos:0.000,0.000,0.000|FS:0,0>';

test('while the start hook runs, another client can neither load nor unload a program, also after it reattaches', async () => {
  useConfig({ events: [{ event: 'gcode:start', trigger: 'gcode', enabled: true, commands: 'G21\nG90' }] });
  trackControllers('Grbl', GrblController);
  expect(await requestOpen()).toBeNull();
  const { controller } = controllers[0];
  const port = SerialPort.instances[0];
  const other = await connectAttachedClient();

  try {
    expect(await new Promise(resolve => {
      client.emit('command', PORT, 'gcode:load', 'a.gcode', 'G0 X1\nG0 X2', {}, resolve);
    })).toBeNull();
    client.emit('command', PORT, 'gcode:start');
    await roundTrip(client);
    // The start hook waits for its first line's reply; the Workflow is still idle
    expect(controller.workflow.state).toBe('idle');
    expect(port.write.mock.calls.map(([data]) => String(data))).toContain('G21\n');

    const reads = [];
    client.on('serialport:read', data => reads.push(data));
    const request = (socket, ...args) => {
      const ack = jest.fn();
      return new Promise(resolve => {
        socket.emit('command', PORT, ...args, (...ackArgs) => {
          ack(...ackArgs);
          resolve(ack);
        });
      });
    };

    const loadAck = await request(other, 'gcode:load', 'b.gcode', 'G0 Y1', {});
    const unloadAck = await request(other, 'gcode:unload');
    const startAck = await request(other, 'gcode:start');

    // Reattaching does not get around the guard
    await roundTrip(other);
    const loadAfterAttachAck = await request(other, 'gcode:load', 'b.gcode', 'G0 Y1', {});
    await roundTrip(client);

    [loadAck, unloadAck, loadAfterAttachAck].forEach(ack => {
      expect(ack).toHaveBeenCalledTimes(1);
      expect(ack.mock.calls[0][0].message).toMatch(/start hook is still running/);
    });
    expect(startAck).toHaveBeenCalledTimes(1);
    expect(startAck.mock.calls[0][0].message).toMatch(/^Refused command "gcode:start"/);
    expect(reads.filter(data => data.startsWith('Refused'))).toEqual([]);
    expect(controller.sender.state.name).toBe('a.gcode');
    expect(port.write.mock.calls.map(([data]) => String(data)).filter(data => data === 'G21\n')).toHaveLength(1);
  } finally {
    other.disconnect();
    useConfig({});
  }
});

test('two clients share a tool-change prompt: it survives one client leaving, reattach shows it, and it is answered once', async () => {
  useConfig({ 'tool.toolChangePolicy': TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS });
  trackControllers('Grbl', GrblController);
  expect(await requestOpen()).toBeNull();
  const { controller } = controllers[0];
  clearInterval(controller.queryTimer);
  controller.ready = true;
  controller.initialized = true;
  const port = SerialPort.instances[0];
  const other = await connectAttachedClient();
  let third = null;

  try {
    expect(await new Promise(resolve => {
      client.emit('command', PORT, 'gcode:load', 'a.gcode', 'G0 X1\nT2 M6\nG0 X2', {}, resolve);
    })).toBeNull();
    client.emit('command', PORT, 'gcode:start');
    await roundTrip(client);

    // The machine stops at the M6; the tool-change sequence runs to its first prompt
    controller.runner.parse('ok');
    controller.runner.parse('ok');
    controller.runner.parse(GRBL_IDLE);
    controller.runner.parse('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T1 F0 S0]');
    controller.runner.parse('ok');
    for (let i = 0; (i < 20) && !controller.feeder.state.hold; ++i) {
      controller.runner.parse('ok');
    }
    const { promptId, msg } = controller.feeder.state.holdReason;
    expect(msg).toBe('Tool Change T2');

    // One client leaves: the job and the prompt stay
    const left = new Promise(resolve => {
      const socket = engine.sockets.find(item => item.id === other.id);
      socket.once('disconnect', resolve);
    });
    other.disconnect();
    await left;
    expect(controller.jobStreamReservation.isToolChangeSequenceRunning()).toBe(true);
    expect(controller.feeder.state.holdReason.promptId).toBe(promptId);

    // A client that attaches now is shown the current prompt
    third = ioClient(`http://127.0.0.1:${server.address().port}`, {
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
    });
    await new Promise((resolve, reject) => {
      third.once('connect', resolve);
      third.once('connect_error', reject);
    });
    const feederStatuses = [];
    third.on('feeder:status', status => feederStatuses.push(status));
    await roundTrip(third);
    expect(feederStatuses[feederStatuses.length - 1].holdReason.promptId).toBe(promptId);

    // It answers the prompt; the same answer from the first client is refused
    port.write.mockClear();
    third.emit('command', PORT, 'feeder:start', { promptId });
    await roundTrip(third);
    expect(port.write.mock.calls.map(([data]) => String(data))).toEqual(['~']);

    const replayAck = await new Promise(resolve => {
      client.emit('command', PORT, 'feeder:start', { promptId }, resolve);
    });
    expect(replayAck.message).toMatch(/no prompt of it is waiting/);
    expect(port.write.mock.calls.map(([data]) => String(data))).toEqual(['~']);

    // Losing the serial connection ends the controller, its job and its prompt
    port.isOpen = false;
    port.emit('close', new Error('lost'));
    await roundTrip(client);
    expect(store.get(KEY)).toBeUndefined();
  } finally {
    other.disconnect();
    if (third) {
      third.disconnect();
    }
    useConfig({});
  }
});
