import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { SerialPortMock } from 'serialport/dist/serialport-mock.js';

const require = createRequire(import.meta.url);

const PORT = '/virtual/cncjs-e2e';
SerialPortMock.binding.createPort(PORT, { manufacturer: 'CNCjs E2E' });

const counts = { open: 0, attach: 0, write: 0 };
let transportBlocked = false;
let primaryTransportBlocked = false;
let attachHeld = false;
let queuedAttaches = [];
let io;
let lastCloseHandler;

function isPrimaryClient(request) {
  return /(?:^|;\s*)cncjs_e2e_client=primary(?:;|$)/.test(request.headers.cookie || '');
}

async function closeTransports(clients) {
  await Promise.all(clients.map(client => new Promise(resolve => {
    if (client.readyState === 'closed') {
      resolve();
      return;
    }
    client.once('close', resolve);
    client.close(true);
  })));
}

function instrumentSocket(socket) {
  const ack = socket.ack;
  socket.ack = function (id) {
    const callback = ack.call(this, id);
    callback.e2eId = id;
    return callback;
  };
  const on = socket.on;
  socket.on = function (event, listener) {
    if (event === 'close') {
      lastCloseHandler = (port, callback) => listener.call(socket, port, callback);
    }
    if (!['open', 'attach', 'write', 'writeln'].includes(event)) {
      return on.call(this, event, listener);
    }
    return on.call(this, event, function (...args) {
      const key = event === 'writeln' ? 'write' : event;
      counts[key] += 1;
      if (event === 'attach' && attachHeld && typeof args[args.length - 1] === 'function') {
        const callback = args[args.length - 1];
        args[args.length - 1] = (...ackArgs) => {
          if (attachHeld) {
            queuedAttaches.push({ socket, callback, id: callback.e2eId, args: ackArgs });
          } else {
            callback(...ackArgs);
          }
        };
      }
      listener.apply(socket, args);
    });
  };
}

function instrumentServer(server) {
  io = server;
  const allowRequest = io.engine.allowRequest;
  io.engine.allowRequest = function (request, callback) {
    if (transportBlocked || (primaryTransportBlocked && isPrimaryClient(request))) {
      callback('E2E transport suspended', false);
      return;
    }
    allowRequest.call(this, request, callback);
  };
  io.on('connection', instrumentSocket);
  return io;
}

const originalLoad = Module._load;
let socketIO;
Module._load = function (request, parent, isMain) {
  if (request === 'serialport') {
    // The real native binding is never loaded or asked to enumerate devices.
    return { SerialPort: SerialPortMock };
  }
  const loaded = originalLoad.call(this, request, parent, isMain);
  if (request === 'socket.io') {
    if (!socketIO) {
      socketIO = new Proxy(loaded, {
        apply(target, thisArg, args) {
          return instrumentServer(Reflect.apply(target, thisArg, args));
        }
      });
    }
    return socketIO;
  }
  return loaded;
};

async function control(command) {
  switch (command) {
    case 'drop': {
      transportBlocked = true;
      await closeTransports(Object.values(io.engine.clients));
      return;
    }
    case 'release':
      transportBlocked = false;
      return;
    case 'dropPrimary': {
      const clients = Object.values(io.engine.clients).filter(client => isPrimaryClient(client.request));
      if (clients.length !== 1) {
        throw new Error(`Expected one primary client, found ${clients.length}`);
      }
      primaryTransportBlocked = true;
      await closeTransports(clients);
      return;
    }
    case 'releasePrimary':
      primaryTransportBlocked = false;
      return;
    case 'closeServerPort':
      if (!lastCloseHandler) {
        throw new Error('No server-side connection has been opened');
      }
      await new Promise((resolve, reject) => {
        lastCloseHandler(PORT, error => error ? reject(error) : resolve());
      });
      return;
    case 'holdAttach':
      attachHeld = true;
      return;
    case 'releaseAttach': {
      attachHeld = false;
      const pending = queuedAttaches;
      queuedAttaches = [];
      pending.forEach(({ socket, callback, args }) => {
        if (socket.connected) {
          callback(...args);
        }
      });
      return;
    }
    case 'sendStaleAttachAck': {
      const stale = queuedAttaches.find(entry => !entry.socket.connected);
      const current = queuedAttaches.find(entry => entry.socket.connected);
      if (!stale || !current || stale.id === undefined || stale.id === current.id) {
        throw new Error('Expected distinct stale and current attach acknowledgements');
      }
      queuedAttaches = queuedAttaches.filter(entry => entry !== stale);
      // Inject the old ACK ID through the active transport to exercise the client guard.
      current.socket.packet({ type: 3, id: stale.id, data: ['Stale attach failed'] });
      return stale.id;
    }
    case 'stats':
      return { ...counts, queuedAttaches: queuedAttaches.length };
    default:
      throw new Error(`Unknown CNCjs fixture command: ${command}`);
  }
}

process.on('message', async message => {
  try {
    const result = await control(message.command);
    process.send({ type: 'response', id: message.id, result });
  } catch (error) {
    process.send({ type: 'response', id: message.id, error: error.message });
  }
});
process.on('disconnect', () => process.exit(0));

const launchServer = require(path.join(process.env.E2E_APP_DIR, 'output/cncjs/server-cli.js'));
launchServer().then(({ port }) => {
  process.send({ type: 'ready', port });
}).catch(error => {
  process.send({ type: 'startup-error', error: error.stack || error.message });
});
