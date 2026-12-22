/* eslint-env jest */
/* eslint no-await-in-loop: 0 */
import fs from 'fs';
import path from 'path';
import config from '../../../../services/configstore';
import store from '../../../../store';
import GrblController from '../../GrblController';
import FakeSerialConnection from './FakeSerialConnection';

// The serial transport is injected (`createConnection` dependency of the
// controller), so no mock of lib/SerialConnection is needed. Each test file
// must still install the logger mock at its top (jest.mock calls are hoisted
// per file, so it cannot live in this module):
//
//   jest.mock('../../../lib/logger', () => require('./helpers/silentLogger'));
//
// The fake clock starts at a fixed instant so sender start/finish times are
// reproducible and can be part of golden files.
export const T0 = 1700000000000;

export const startClock = () => {
  jest.useFakeTimers({ now: T0 });
};

export const stopClock = () => {
  jest.useRealTimers();
};

// Advance the fake clock and let promise continuations run (delay(), async
// command handlers).
export const advance = async (ms) => {
  await jest.advanceTimersByTimeAsync(ms);
};

export const flush = async () => {
  await jest.advanceTimersByTimeAsync(0);
};

// A client socket that records every event it receives, in order.
// `machine:state` is recorded only with `{ machine: true }`: the existing suites pin the legacy
// event streams, which `machine:state` extends without changing (see MachineSession.test.js).
export const createSocket = (id = 'socket-1', { machine = false } = {}) => {
  const events = [];
  return {
    id,
    events,
    emit: (name, ...args) => {
      if (name === 'machine:state' && !machine) {
        return;
      }
      events.push([name, ...JSON.parse(JSON.stringify(args))]);
    },
    names: () => events.map(e => e[0]),
    clear: () => {
      events.length = 0;
    },
    only: (...names) => events.filter(e => names.includes(e[0])),
    without: (...names) => events.filter(e => !names.includes(e[0])),
  };
};

// Builds a controller wired to a FakeSerialConnection and one attached socket.
//
// options.configValues  key -> value map served by config.get (default: provided default)
// options.open          false to skip the open() handshake (default true)
// options.ready         true to feed the Grbl startup banner after opening
// options.attach        false to not attach the default socket
export const createHarness = async (options = {}) => {
  const {
    configValues = {},
    open = true,
    ready = false,
    attach = true,
    controllerOptions = {},
  } = options;

  jest.spyOn(config, 'get').mockImplementation((key, defaultValue) => (
    Object.prototype.hasOwnProperty.call(configValues, key) ? configValues[key] : defaultValue
  ));
  const storeUnset = jest.spyOn(store, 'unset').mockImplementation(() => {});

  FakeSerialConnection.instances.length = 0;
  const engine = { io: { emit: jest.fn() } };
  const controller = new GrblController(engine, {
    port: '/dev/ttyFAKE',
    baudrate: 115200,
    rtscts: false,
    ...controllerOptions,
  }, {
    // Injected transport: no jest.mock of lib/SerialConnection needed
    createConnection: (settings) => new FakeSerialConnection(settings),
  });
  const connection = FakeSerialConnection.instances[0];

  const triggers = [];
  const trigger = controller.event.trigger.bind(controller.event);
  controller.event.trigger = (name, ...rest) => {
    triggers.push(name);
    return trigger(name, ...rest);
  };

  const socket = createSocket();
  if (attach) {
    controller.addConnection(socket);
  }

  const h = {
    controller,
    connection,
    engine,
    socket,
    triggers,
    storeUnset,
    wire: connection.wire,
    openCallback: jest.fn(),

    // Device -> host
    receive: (...lines) => lines.forEach(line => connection.receive(line)),

    // Everything written since the last call, then forget it.
    takeWire: () => connection.wire.splice(0, connection.wire.length),

    // Advance time by whole 250 ms ticks.
    tick: async (n = 1) => {
      for (let i = 0; i < n; i++) {
        await advance(250);
      }
    },

    openPort: async () => {
      controller.open(h.openCallback);
      await flush();
    },

    // Banner -> ready; consumes the `$$` init write and the controller:ready delay.
    boot: async (banner = 'Grbl 1.1h [\'$\' for help]') => {
      connection.receive(banner);
      await advance(50);
    },
  };

  if (open) {
    await h.openPort();
    if (ready) {
      await h.boot();
    }
  }

  return h;
};

export const destroyHarness = (h) => {
  if (h && h.controller && h.controller.queryTimer) {
    clearInterval(h.controller.queryTimer);
  }
};

// Golden files: JSON under __tests__/golden. Run with UPDATE_GOLDEN=1 to
// (re)write them, then review the diff.
const GOLDEN_DIR = path.join(__dirname, '..', 'golden');

export const expectGolden = (name, actual) => {
  const file = path.join(GOLDEN_DIR, `${name}.json`);
  const serialized = JSON.stringify(actual, null, 2) + '\n';
  if (process.env.UPDATE_GOLDEN) {
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });
    fs.writeFileSync(file, serialized);
    return;
  }
  if (!fs.existsSync(file)) {
    throw new Error(`Missing golden file ${file}. Run with UPDATE_GOLDEN=1 to create it.`);
  }
  expect(JSON.parse(JSON.stringify(actual))).toEqual(JSON.parse(fs.readFileSync(file, 'utf8')));
};

// Make control characters visible in golden files and failure output.
// eslint-disable-next-line no-control-regex
export const visible = (data) => String(data).replace(/[\x00-\x1f\x80-\xff]/g, (c) => {
  if (c === '\n') {
    return '\\n';
  }
  return '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0');
});

// Golden-friendly event list: `[name, ...args]` -> `{ name, args }`. The backward
// compatibility duplicates (`Grbl:state`, `Grbl:settings`) are collapsed to a marker
// when their payload equals that of the event right before them (asserted here, so
// the golden stays short but a divergence still fails).
export const toGoldenEvents = (events) => events.map(([name, ...args], i) => {
  const legacy = { 'Grbl:state': 'controller:state', 'Grbl:settings': 'controller:settings' }[name];
  if (legacy) {
    const prev = events[i - 1];
    if (!prev || prev[0] !== legacy || JSON.stringify(prev.slice(2)) !== JSON.stringify(args)) {
      return { name, args };
    }
    return { name, args: `same payload as ${legacy}` };
  }
  return { name, args };
});

export const restoreAll = () => {
  jest.restoreAllMocks();
};

export { GrblController, FakeSerialConnection };
