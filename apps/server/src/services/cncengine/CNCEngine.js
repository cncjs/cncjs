import { ensureArray } from 'ensure-type';
import noop from 'lodash/noop';
import { SerialPort } from 'serialport';
import { Server } from 'socket.io';
import EventTrigger from '../../lib/EventTrigger';
import logger from '../../lib/logger';
import settings from '../../config/settings';
import store from '../../store';
import config from '../configstore';
import taskRunner from '../taskrunner';
import monitor from '../monitor';
import keypad from '../keypad';
import {
  GrblController,
  MarlinController,
  SmoothieController,
  TinyGController
} from '../../controllers';
import { GRBL } from '../../controllers/Grbl/constants';
import { MARLIN } from '../../controllers/Marlin/constants';
import { SMOOTHIE } from '../../controllers/Smoothie/constants';
import { G2CORE, TINYG } from '../../controllers/TinyG/constants';
import { createSocketAuth } from './socket-auth';
import { getAllowedOrigins, getSocketCorsOptions } from '../../lib/allowed-origins';
import { toWireError, wireAck } from '../../controllers/utils/wire-error';
import {
  authorizeIPAddress,
  validateUser
} from '../../access-control';

const log = logger('service:cncengine');

// Maximum size of one Socket.IO message (G-code files are sent over the socket).
export const MAX_HTTP_BUFFER_SIZE = 100 * 1024 * 1024;

// Case-insensitive equality checker.
// @param {string} str1 First string to check.
// @param {string} str2 Second string to check.
// @return {boolean} True if str1 and str2 are the same string, ignoring case.
const caseInsensitiveEquals = (str1, str2) => {
  str1 = str1 ? (str1 + '').toUpperCase() : '';
  str2 = str2 ? (str2 + '').toUpperCase() : '';
  return str1 === str2;
};

const isValidController = (controller) => (
  // Grbl
  caseInsensitiveEquals(GRBL, controller) ||
    // Marlin
    caseInsensitiveEquals(MARLIN, controller) ||
    // Smoothie
    caseInsensitiveEquals(SMOOTHIE, controller) ||
    // g2core
    caseInsensitiveEquals(G2CORE, controller) ||
    // TinyG
    caseInsensitiveEquals(TINYG, controller)
);

const mergePorts = (detectedPorts, configuredPorts) => {
  // Configured entries override metadata while preserving first-seen path order.
  const portsByPath = new Map();
  detectedPorts.forEach(port => portsByPath.set(port.path, port));
  configuredPorts.forEach(port => {
    const existingPort = portsByPath.get(port.path);
    portsByPath.set(port.path, existingPort ? Object.assign({}, existingPort, port) : port);
  });
  return Array.from(portsByPath.values());
};

// Capabilities of the server itself (announced in `startup`), as opposed to the per-port ones of `serialport:open`.
export const SERVER_CAPABILITIES = ['session:resume'];

const protocolError = (code, message) => ({ code, message });

const isUsablePort = (port) => typeof port === 'string' && port !== '' && !port.includes('\0');

// The controller registered for `port`, if any. An array path: a port name is data, not a lodash path.
const getController = (port) => (isUsablePort(port) ? store.get(['controllers', port]) : undefined);

// Answers a request that cannot be served: through its acknowledgement callback if it carries one,
// otherwise as a `protocol:error` event so the sender is not left guessing.
const reject = (socket, args, error) => {
  const ack = args.find(arg => typeof arg === 'function');
  if (ack) {
    ack(error);
    return;
  }
  socket.emit('protocol:error', error);
};

class CNCEngine {
    controllerClass = {};

    listener = {
      taskStart: (...args) => {
        if (this.io) {
          this.io.emit('task:start', ...args);
        }
      },
      taskFinish: (...args) => {
        if (this.io) {
          this.io.emit('task:finish', ...args);
        }
      },
      taskError: (taskId, err) => {
        if (this.io) {
          // An Error would arrive as `{}`
          this.io.emit('task:error', taskId, toWireError(err, 'ERR_TASK'));
        }
      },
      configChange: (...args) => {
        if (this.io) {
          this.io.emit('config:change', ...args);
        }
      },
      watchDirectoryChange: (...args) => {
        if (this.io) {
          this.io.emit('watchdir:change', ...args);
        }
      }
    };

    server = null;

    io = null;

    sockets = [];

    // port -> { controller, waiters: [{ socket, callback }] } for every `open` that is still in flight
    opening = new Map();

    // Event Trigger
    event = new EventTrigger((event, trigger, commands) => {
      log.debug(`EventTrigger: event="${event}", trigger="${trigger}", commands="${commands}"`);
      if (trigger === 'system') {
        taskRunner.run(commands);
      }
    });

    // @param {object} server The HTTP server instance.
    // @param {string} controller Specify CNC controller.
    start(server, controller = '') {
      // Fallback to an empty string if the controller is not valid
      if (!isValidController(controller)) {
        controller = '';
      }

      // Grbl
      if (!controller || caseInsensitiveEquals(GRBL, controller)) {
        this.controllerClass[GRBL] = GrblController;
      }
      // Marlin
      if (!controller || caseInsensitiveEquals(MARLIN, controller)) {
        this.controllerClass[MARLIN] = MarlinController;
      }
      // Smoothie
      if (!controller || caseInsensitiveEquals(SMOOTHIE, controller)) {
        this.controllerClass[SMOOTHIE] = SmoothieController;
      }
      // TinyG / G2core
      if (!controller || caseInsensitiveEquals(G2CORE, controller) || caseInsensitiveEquals(TINYG, controller)) {
        this.controllerClass[TINYG] = TinyGController;
      }

      if (Object.keys(this.controllerClass).length === 0) {
        throw new Error(`No valid CNC controller specified (${controller})`);
      }

      const loadedControllers = Object.keys(this.controllerClass);
      log.debug(`Loaded controllers: ${loadedControllers}`);

      this.stop();

      taskRunner.on('start', this.listener.taskStart);
      taskRunner.on('finish', this.listener.taskFinish);
      taskRunner.on('error', this.listener.taskError);
      config.on('change', this.listener.configChange);
      monitor.on('change', this.listener.watchDirectoryChange);

      // System Trigger: Startup
      this.event.trigger('startup');

      this.server = server;

      // Socket.IO 4 sends no CORS headers by default (same-origin only). Pendants served from
      // another origin need an explicit `allowedOrigins` list in the config file.
      const { origins: allowedOrigins, invalid: invalidOrigins } = getAllowedOrigins();
      if (invalidOrigins.length > 0) {
        log.warn(`Ignoring invalid allowedOrigins entries (expected "http(s)://host[:port]"): ${invalidOrigins.join(', ')}`);
      }
      log.info(allowedOrigins.length > 0
        ? `Cross-origin access allowed for: ${allowedOrigins.join(', ')}`
        : 'Cross-origin access: same-origin only (no allowedOrigins configured)');

      this.io = new Server(this.server, {
        cors: getSocketCorsOptions(allowedOrigins),
        serveClient: true,
        path: '/socket.io',
        // The client sends whole G-code files over the socket (`gcode:load`). Socket.IO 4 defaults
        // to 1 MB (Engine.IO 3 allowed 100 MB), so keep the old 100 MB limit explicitly.
        maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
        // Third-party pendants (cncjs-pendant-*) still ship socket.io-client 2.x (Engine.IO v3).
        allowEIO3: true
      });

      this.io.use(createSocketAuth(settings.secret));

      // Wireless keypad (docs/keypad.md): status events go to every client
      keypad.start(this.io);

      this.io.use(async (socket, next) => {
        try {
          // IP Address Access Control
          const ipaddr = socket.handshake.address;
          await authorizeIPAddress(ipaddr);

          // User Validation
          const user = socket.decoded_token || {};
          await validateUser(user);
        } catch (err) {
          log.warn(err);
          next(err);
          return;
        }

        next();
      });

      this.io.on('connection', (socket) => {
        const address = socket.handshake.address;
        const user = socket.decoded_token || {};
        log.debug(`New connection from ${address}: id=${socket.id}, user.id=${user.id}, user.name=${user.name}`);

        // Add to the socket pool
        this.sockets.push(socket);

        keypad.attachSocket(socket);

        socket.emit('startup', {
          loadedControllers: Object.keys(this.controllerClass),
          capabilities: SERVER_CAPABILITIES,

          // User-defined baud rates and ports
          baudrates: ensureArray(config.get('baudrates', [])),
          ports: ensureArray(config.get('ports', []))
        });

        socket.on('disconnect', () => {
          log.debug(`Disconnected from ${address}: id=${socket.id}, user.id=${user.id}, user.name=${user.name}`);

          const controllers = store.get('controllers', {});
          Object.keys(controllers).forEach(port => {
            const controller = controllers[port];
            if (!controller) {
              return;
            }
            controller.removeConnection(socket);
          });
          this.opening.forEach(({ controller, waiters }) => {
            controller.removeConnection(socket);
            const index = waiters.findIndex(waiter => waiter.socket === socket);
            if (index >= 0) {
              waiters.splice(index, 1);
            }
          });

          // Remove from socket pool
          this.sockets.splice(this.sockets.indexOf(socket), 1);
        });

        socket.on('list', () => {
          log.debug(`socket.list(): id=${socket.id}`);

          SerialPort.list()
            .then(detectedPorts => {
              const configuredPorts = ensureArray(config.get('ports', []));
              const mergedPorts = mergePorts(detectedPorts, configuredPorts);

              const controllers = store.get('controllers', {});
              const portsInUse = Object.keys(controllers)
                .filter(port => {
                  const controller = controllers[port];
                  return controller && controller.isOpen();
                });

              const ports = mergedPorts.map(port => ({
                port: port.path,
                manufacturer: port.manufacturer,
                inuse: portsInUse.indexOf(port.path) >= 0
              }));

              socket.emit('serialport:list', ports);
            })
            .catch(err => {
              log.error(err);
            });
        });

        // Open serial port
        //
        // Answers exactly once per request, for every controller type: `callback(null)` once the socket is
        // attached to an open port, `callback({ code, message })` otherwise. Requests for a port that is
        // being opened join that attempt instead of starting a second one.
        socket.on('open', (port, options, callback = noop) => {
          if (typeof options === 'function') {
            callback = options;
            options = {};
          }
          if (typeof callback !== 'function') {
            callback = noop;
          }

          log.debug(`socket.open("${port}", ${JSON.stringify(options)}): id=${socket.id}`);

          if (!isUsablePort(port)) {
            callback(protocolError('EINVAL', 'The port must be a non-empty string'));
            return;
          }

          const pending = this.opening.get(port);
          if (pending) {
            pending.controller.addConnection(socket);
            pending.waiters.push({ socket, callback });
            return;
          }

          let controller = getController(port);
          if (!controller) {
            let { controllerType = GRBL, baudrate, rtscts, pin } = { ...options };

            if (controllerType === 'TinyG2') {
              // TinyG2 is deprecated and will be removed in a future release
              controllerType = TINYG;
            }

            const Controller = this.controllerClass[controllerType];
            if (!Controller) {
              const err = `Not supported controller: ${controllerType}`;
              log.error(err);
              callback(protocolError('ENOTSUP', err));
              return;
            }

            const engine = this;
            try {
              controller = new Controller(engine, {
                port: port,
                baudrate: baudrate,
                rtscts: !!rtscts,
                pin,
              });
            } catch (err) {
              // e.g. a missing or invalid baud rate: answer the client instead of throwing out of the handler
              log.error(`Failed to create the ${controllerType} controller for "${port}":`, err);
              callback(protocolError('EINVAL', err.message));
              return;
            }
          }

          controller.addConnection(socket);

          if (controller.isOpen()) {
            // Join the room
            socket.join(port);

            callback(null);
            return;
          }

          const entry = { controller, waiters: [{ socket, callback }] };
          this.opening.set(port, entry);

          let settled = false;
          const settle = (err) => {
            if (settled) {
              return;
            }
            settled = true;
            this.opening.delete(port);

            if (err) {
              // The controller has destroyed itself; make sure nothing of it stays registered
              if (getController(port) === controller) {
                store.unset(['controllers', port]);
              }
              const wireError = toWireError(err, 'ERR_OPEN');
              entry.waiters.forEach(waiter => waiter.callback(wireError));
              return;
            }

            // System Trigger: Open a serial port
            this.event.trigger('port:open');

            store.set(['controllers', port], controller);

            entry.waiters.forEach(({ socket: waiterSocket, callback: waiterCallback }) => {
              if (waiterSocket.connected) {
                // Join the room
                waiterSocket.join(port);
              } else {
                controller.removeConnection(waiterSocket);
              }
              waiterCallback(null);
            });
          };

          try {
            controller.open(settle);
          } catch (err) {
            log.error(`Failed to open serial port "${port}":`, err);
            settle(err);
          }
        });

        // Close serial port
        socket.on('close', (port, callback = noop) => {
          if (typeof callback !== 'function') {
            callback = noop;
          }

          log.debug(`socket.close("${port}"): id=${socket.id}`);

          if (this.opening.has(port)) {
            callback(protocolError('EBUSY', `Serial port "${port}" is being opened`));
            return;
          }

          const controller = getController(port);
          if (!controller) {
            const err = `Serial port "${port}" not accessible`;
            log.error(err);
            callback(protocolError('ENOPORT', err));
            return;
          }

          // System Trigger: Close a serial port
          this.event.trigger('port:close');

          // Leave the room
          socket.leave(port);

          controller.close(err => {
            // Remove controller from store
            store.unset(['controllers', port]);

            // Destroy controller
            controller.destroy();

            callback(null);
          });
        });

        // Re-attach to the open port(s) after a reconnect: a new socket is in none of the controllers' client
        // lists and none of the rooms, so it would hear nothing. `{ port }` limits it to one port, without it
        // the socket attaches to every open port. The controller replays its state to the socket (for Grbl
        // ending with `machine:state`), the same as for a fresh `open`.
        socket.on('session:resume', (...args) => {
          const callback = args.find(arg => typeof arg === 'function') || noop;
          const request = args.find(arg => arg && typeof arg === 'object') || {};
          const only = request.port;

          log.debug(`socket.session:resume(${JSON.stringify(only)}): id=${socket.id}`);

          if (only !== undefined && !isUsablePort(only)) {
            callback(protocolError('EINVAL', 'The port must be a non-empty string'));
            return;
          }

          const controllers = store.get('controllers', {});
          const openPorts = Object.keys(controllers).filter(port => {
            const controller = controllers[port];
            return controller && controller.isOpen();
          });

          const attached = openPorts.filter(port => only === undefined || port === only);
          attached.forEach(port => {
            controllers[port].addConnection(socket);
            socket.join(port);
          });

          callback(null, {
            ports: openPorts.map(port => ({ port, inuse: true })),
            attached
          });
        });

        socket.on('command', (port, cmd, ...args) => {
          log.debug(`socket.command("${port}", "${cmd}"): id=${socket.id}`);

          // Errors that a handler reports through an acknowledgement leave as ProtocolError
          args = args.map(arg => (typeof arg === 'function' ? wireAck(arg) : arg));

          const controller = getController(port);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            reject(socket, args, protocolError('ENOPORT', `Serial port "${port}" not accessible`));
            return;
          }

          if (typeof controller.clientCommand === 'function') {
            // Lets handlers know which socket asked (jog dead-man sessions)
            controller.clientCommand(socket, cmd, ...args);
            return;
          }
          controller.command.apply(controller, [cmd].concat(args));
        });

        socket.on('write', (port, data, context = {}) => {
          log.debug(`socket.write("${port}", "${data}", ${JSON.stringify(context)}): id=${socket.id}`);

          const controller = getController(port);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            reject(socket, [], protocolError('ENOPORT', `Serial port "${port}" not accessible`));
            return;
          }

          // Controllers that guard raw client writes (Grbl: blocked while a program runs) expose clientWrite
          (controller.clientWrite || controller.write).call(controller, data, context);
        });

        socket.on('writeln', (port, data, context = {}) => {
          log.debug(`socket.writeln("${port}", "${data}", ${JSON.stringify(context)}): id=${socket.id}`);

          const controller = getController(port);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            reject(socket, [], protocolError('ENOPORT', `Serial port "${port}" not accessible`));
            return;
          }

          (controller.clientWriteln || controller.writeln).call(controller, data, context);
        });
      });
    }

    stop() {
      keypad.stop();
      if (this.io) {
        this.io.close();
        this.io = null;
      }
      this.sockets = [];
      this.opening.clear();
      this.server = null;

      taskRunner.removeListener('start', this.listener.taskStart);
      taskRunner.removeListener('finish', this.listener.taskFinish);
      taskRunner.removeListener('error', this.listener.taskError);
      config.removeListener('change', this.listener.configChange);
      monitor.removeListener('change', this.listener.watchDirectoryChange);
    }
}

export default CNCEngine;
