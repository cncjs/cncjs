import { ensureArray } from 'ensure-type';
import noop from 'lodash/noop';
import { SerialPort } from 'serialport';
import socketIO from 'socket.io';
import socketioJwt from 'socketio-jwt';
import EventTrigger from '../../lib/EventTrigger';
import logger from '../../lib/logger';
import settings from '../../config/settings';
import store from '../../store';
import config from '../configstore';
import taskRunner from '../taskrunner';
import monitor from '../monitor';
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
import {
  CLIENT_REQUEST_COMMAND,
  CLIENT_REQUEST_WRITE,
  CLIENT_REQUEST_WRITELN,
} from '../../controllers/utils/client-requests';
import {
  authorizeIPAddress,
  validateUser
} from '../../access-control';

const log = logger('service:cncengine');

/**
 * @brief Refuses a client request: logs it, tells the requesting client and acknowledges it once.
 * @param socket - the client socket the request came from
 * @param reason - the refusal message
 * @param callback - the request's acknowledgement callback, if it has one; it receives { message }
 * @param quiet - true to leave the refusal out of the requester's Console, e.g. for an empty line
 *   (Enter on an empty Console line during a job), where it would only be noise
 */
const refuseClientRequest = (socket, reason, callback, { quiet = false } = {}) => {
  log.warn(`${reason} id=${socket.id}`);
  if (!quiet) {
    socket.emit('serialport:read', reason);
  }

  if (typeof callback === 'function') {
    // Socket.IO sends an Error as {}, so the message goes as a plain object
    callback({ message: reason });
  }
};

/**
 * @brief Tells whether written data holds nothing but white space and line endings.
 * @param data - the data of a write or writeln request
 * @return true for an empty line
 */
const isBlankLine = (data) => (String(data ?? '').trim().length === 0);

/**
 * @brief Separates the optional context and acknowledgement callback of a `write` or `writeln` request.
 * @param context - the argument after the data: the context, the callback, or nothing
 * @param callback - the argument after the context
 * @return { context, callback }; callback is null when the request has none
 */
const parseWriteArgs = (context, callback) => {
  if (typeof context === 'function') {
    return { context: {}, callback: context };
  }

  return {
    context: { ...context },
    callback: (typeof callback === 'function') ? callback : null,
  };
};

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
      taskError: (...args) => {
        if (this.io) {
          this.io.emit('task:error', ...args);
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
      this.io = socketIO(this.server, {
        serveClient: true,
        path: '/socket.io'
      });

      this.io.use(socketioJwt.authorize({
        secret: settings.secret,
        handshake: true
      }));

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

        socket.emit('startup', {
          loadedControllers: Object.keys(this.controllerClass),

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

        // Attach to an existing open serial port without opening it
        socket.on('attach', (port, callback = noop) => {
          if (typeof callback !== 'function') {
            callback = noop;
          }
          if (typeof port !== 'string' || !port) {
            callback(new Error('Invalid serial port'));
            return;
          }

          log.debug(`socket.attach("${port}"): id=${socket.id}`);

          const controllers = store.get('controllers', {});
          const controller = Object.prototype.hasOwnProperty.call(controllers, port) ? controllers[port] : null;
          if (!controller || !controller.isOpen()) {
            const err = new Error(`Serial port "${port}" not accessible`);
            log.error(err.message);
            callback(err);
            return;
          }

          controller.addConnection(socket);
          if (!controller.sender.state.gcode) {
            socket.emit('gcode:unload');
          }
          socket.join(port);
          callback(null);
        });

        // Open serial port
        socket.on('open', (port, options, callback = noop) => {
          if (typeof callback !== 'function') {
            callback = noop;
          }

          log.debug(`socket.open("${port}", ${JSON.stringify(options)}): id=${socket.id}`);

          let controller = store.get(`controllers["${port}"]`);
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
              callback(new Error(err));
              return;
            }

            const engine = this;
            controller = new Controller(engine, {
              port: port,
              baudrate: baudrate,
              rtscts: !!rtscts,
              pin,
            });
          }

          controller.addConnection(socket);

          if (controller.isOpen()) {
            // Join the room
            socket.join(port);

            callback(null);
            return;
          }

          controller.open((err = null) => {
            if (err) {
              callback(err);
              return;
            }

            // System Trigger: Open a serial port
            this.event.trigger('port:open');

            if (store.get(`controllers["${port}"]`)) {
              log.error(`Serial port "${port}" was not properly closed`);
            }
            store.set(`controllers[${JSON.stringify(port)}]`, controller);

            // Join the room
            socket.join(port);

            callback(null);
          });
        });

        // Close serial port
        socket.on('close', (port, callback = noop) => {
          if (typeof callback !== 'function') {
            callback = noop;
          }

          log.debug(`socket.close("${port}"): id=${socket.id}`);

          const controller = store.get(`controllers["${port}"]`);
          if (!controller) {
            const err = `Serial port "${port}" not accessible`;
            log.error(err);
            callback(new Error(err));
            return;
          }

          // System Trigger: Close a serial port
          this.event.trigger('port:close');

          // Leave the room
          socket.leave(port);

          controller.close(err => {
            // Remove controller from store
            store.unset(`controllers[${JSON.stringify(port)}]`);

            // Destroy controller
            controller.destroy();

            callback(null);
          });
        });

        socket.on('command', (port, cmd, ...args) => {
          log.debug(`socket.command("${port}", "${cmd}"): id=${socket.id}`);

          const controller = store.get(`controllers["${port}"]`);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            return;
          }

          const admission = controller.checkClientRequest({ type: CLIENT_REQUEST_COMMAND, cmd, args });
          if (!admission.allowed) {
            const lastArg = args[args.length - 1];
            refuseClientRequest(socket, admission.reason, (typeof lastArg === 'function') ? lastArg : null);
            return;
          }

          controller.command.apply(controller, [cmd].concat(args));
        });

        socket.on('write', (port, data, ...rest) => {
          const { context, callback } = parseWriteArgs(...rest);
          log.debug(`socket.write("${port}", "${data}", ${JSON.stringify(context)}): id=${socket.id}`);

          const controller = store.get(`controllers["${port}"]`);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            return;
          }

          const admission = controller.checkClientRequest({ type: CLIENT_REQUEST_WRITE, data });
          if (!admission.allowed) {
            refuseClientRequest(socket, admission.reason, callback, { quiet: isBlankLine(data) });
            return;
          }

          controller.write(data, context);

          // The acknowledgement reports admission, not that the controller has answered the data
          if (callback) {
            callback(null);
          }
        });

        socket.on('writeln', (port, data, ...rest) => {
          const { context, callback } = parseWriteArgs(...rest);
          log.debug(`socket.writeln("${port}", "${data}", ${JSON.stringify(context)}): id=${socket.id}`);

          const controller = store.get(`controllers["${port}"]`);
          if (!controller || controller.isClose()) {
            log.error(`Serial port "${port}" not accessible`);
            return;
          }

          const admission = controller.checkClientRequest({ type: CLIENT_REQUEST_WRITELN, data });
          if (!admission.allowed) {
            refuseClientRequest(socket, admission.reason, callback, { quiet: isBlankLine(data) });
            return;
          }

          controller.writeln(data, context);

          // The acknowledgement reports admission, not that the controller has answered the data
          if (callback) {
            callback(null);
          }
        });
      });
    }

    stop() {
      if (this.io) {
        this.io.close();
        this.io = null;
      }
      this.sockets = [];
      this.server = null;

      taskRunner.removeListener('start', this.listener.taskStart);
      taskRunner.removeListener('finish', this.listener.taskFinish);
      taskRunner.removeListener('error', this.listener.taskError);
      config.removeListener('change', this.listener.configChange);
      monitor.removeListener('change', this.listener.watchDirectoryChange);
    }
}

export default CNCEngine;
