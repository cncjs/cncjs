import delay from '../../lib/delay';
import logger from '../../lib/logger';
import SerialConnection from '../../lib/SerialConnection';
import store from '../../store';
import { toWireError } from '../utils/wire-error';
import { GRBL_CAPABILITIES } from './constants';

const log = logger('controller:Grbl');

// `serialport:close` reason when the device went away (USB unplugged, port closed by the OS)
export const CLOSE_REASON_LOST = 'lost';

// A write error that means the device is gone (or never takes data again), as opposed to a transient one.
const LOST_PORT_CODES = new Set(['EIO', 'ENXIO', 'EBADF', 'ENODEV', 'EWRITESTALL']);
const isPortLost = (err) => Boolean(err) && (
  err.disconnected === true ||
  LOST_PORT_CODES.has(err.code) ||
  /port is not open/i.test(String(err.message))
);

// How long a reconnect waits for the old port to close before it opens the new one
const RECONNECT_CLOSE_TIMEOUT_MS = 3000;

const defaultCreateConnection = (options) => new SerialConnection(options);

/**
 * Serial transport lifecycle of a Grbl controller: builds the connection,
 * wires its events, opens and closes it (DTR/RTS control flags, client
 * notifications) and applies the `$13` write filter.
 *
 * The connection is created through `createConnection`, which is the seam for
 * tests (`new GrblController(engine, options, { createConnection })` with a
 * fake instead of `jest.mock('lib/SerialConnection')`).
 */
class GrblConnection {
  // The transport (SerialConnection or a stand-in); null once destroyed.
  connection = null;

  // True while an open() is in flight.
  opening = false;

  // Set once the port was lost (handleLost) or the controller destroyed; both make late events no-ops.
  lost = false;

  destroyed = false;

  /**
   * @param {object} host The controller: `runner`, `options`, `engine`, `type`,
   *   `ready`/`initialized` flags, `emit`, `close`, `destroy`, `command`,
   *   `clearActionValues`, `workflow`, `sender`.
   * @param {object} [deps]
   * @param {function} [deps.createConnection] `(options) => connection`
   */
  constructor(host, { createConnection = defaultCreateConnection } = {}) {
    this.host = host;

    const { port, baudrate, rtscts } = host.options;
    this.connection = createConnection({
      path: port,
      baudRate: baudrate,
      rtscts: rtscts,
      writeFilter: (data) => this.writeFilter(data),
    });
  }

  listeners = {
    data: (data) => {
      log.silly(`< ${data}`);
      this.host.runner.parse('' + data);
    },
    close: (err) => {
      const { host } = this;
      host.ready = false;
      if (err) {
        log.warn(`Disconnected from serial port "${host.options.port}":`, err);
      }
      this.handleLost();
    },
    error: (err) => {
      const { host } = this;
      host.ready = false;
      if (err) {
        log.error(`Unexpected error while reading/writing serial port "${host.options.port}":`, err);
      }
      // A write to a port that is gone (`Port is not open`, EIO, a stalled queue) is the same loss as `close`:
      // the stream may never emit `close` after it.
      if (isPortLost(err)) {
        this.handleLost();
      }
    }
  };

  // The port went away without the user asking for it (USB unplugged or re-enumerated, the stream failed).
  // Runs once: the controller is closed, unregistered and destroyed, the clients get `serialport:close`
  // with reason `lost`, and the server stays up. Later events of the same dead port are ignored.
  handleLost() {
    const { host } = this;
    if (this.lost || this.destroyed || !this.connection) {
      return;
    }
    this.lost = true;

    // B12: a close that the user did not ask for (the user's close detaches these listeners
    // first). The program is dropped with the controller, so leave a trace of it.
    const { name, gcode, sent, total } = host.sender.state;
    if (gcode) {
      log.warn(`Connection to "${host.options.port}" lost while program "${name}" was loaded (sent=${sent}, total=${total}, workflow=${host.workflow.state}); the program is unloaded`);
    } else {
      log.warn(`Connection to "${host.options.port}" lost`);
    }

    host.close(() => {
      // Remove controller from store
      const port = host.options.port;
      store.unset(`controllers[${JSON.stringify(port)}]`);

      // Destroy controller
      host.destroy();
    }, { reason: CLOSE_REASON_LOST });
  }

  // Keeps `$13` of the runner in sync with what the user writes to the machine.
  writeFilter(data) {
    const line = data.trim();

    if (!line) {
      return data;
    }

    { // Grbl settings: $0-$255
      const r = line.match(/^(\$\d{1,3})=([\d\.]+)$/);
      if (r) {
        const { runner } = this.host;
        const name = r[1];
        const value = Number(r[2]);
        if ((name === '$13') && (value >= 0) && (value <= 65535)) {
          const nextSettings = {
            ...runner.settings,
            settings: {
              ...runner.settings.settings,
              [name]: value ? '1' : '0'
            }
          };
          runner.settings = nextSettings; // enforce change
        }
      }
    }

    return data;
  }

  isOpen() {
    return this.connection && this.connection.isOpen;
  }

  isClose() {
    return !(this.isOpen());
  }

  write(data) {
    if (!this.connection) {
      return;
    }
    try {
      this.connection.write(data);
    } catch (err) {
      // The transport reports a failing write through its `error` event; a throw is the last resort.
      log.error(`Failed to write to serial port "${this.host.options.port}":`, err);
      this.listeners.error(err);
    }
  }

  // Calls `callback` exactly once: `callback(err)` when the port cannot be
  // opened (the controller is then destroyed, nothing is left behind),
  // `callback()` when it is open (also when it already was).
  open(callback) {
    const { host } = this;
    const { port, baudrate, pin } = host.options;

    if (!this.connection) {
      callback(new Error(`Serial port "${port}" is not available`));
      return;
    }

    if (this.opening) {
      callback(new Error(`Serial port "${port}" is being opened`));
      return;
    }

    if (this.isOpen()) {
      // Idempotent: the port is already open, the caller still gets its answer
      log.debug(`Serial port "${port}" is already open`);
      callback();
      return;
    }

    this.opening = true;

    const { connection } = this;
    connection.on('data', this.listeners.data);
    connection.on('close', this.listeners.close);
    connection.on('error', this.listeners.error);

    connection.open(async (err) => {
      if (err) {
        this.opening = false;
        log.error(`Error opening serial port "${port}":`, err);
        this.abortOpen(connection);
        host.emit('serialport:error', { err: toWireError(err, 'ERR_OPEN'), port: port });
        host.destroy();
        callback(err); // notify error
        return;
      }

      let setOptions = null;
      try {
        // Set DTR and RTS control flags if they exist
        if (typeof pin?.dtr === 'boolean') {
          setOptions = {
            ...setOptions,
            dtr: pin?.dtr,
          };
        }
        if (typeof pin?.rts === 'boolean') {
          setOptions = {
            ...setOptions,
            rts: pin?.rts,
          };
        }

        if (setOptions) {
          await delay(100);
          await this.connection.port.set(setOptions);
          await delay(100);
        }
      } catch (err) {
        log.error('Failed to set control flags:', { err, port });
      }

      if (this.lost || this.destroyed) {
        // The device went away while the control flags were set; the controller is gone already
        this.opening = false;
        callback(new Error(`Serial port "${port}" was closed while it was opened`));
        return;
      }

      host.emit('serialport:open', {
        port: port,
        baudrate: baudrate,
        controllerType: host.type,
        inuse: true,
        capabilities: GRBL_CAPABILITIES
      });

      // Emit a change event to all connected sockets
      if (host.engine.io) {
        host.engine.io.emit('serialport:change', {
          port: port,
          inuse: true
        });
      }

      this.opening = false;
      host.watchdog?.arm();
      callback(); // register controller

      log.debug(`Connected to serial port "${port}"`);

      host.workflow.stop();

      // Clear action values
      host.clearActionValues();

      if (host.sender.state.gcode) {
        // Unload G-code
        host.command('gcode:unload');
      }
    });
  }

  // Closes the port and opens it again (a frozen USB link, a stuck controller; Grbl resets on DTR). Unlike
  // `close()` it announces nothing to the clients: they stay attached, the program that ran is stopped and
  // unloaded by `open()` as for any new connection. Calls `callback(err)` once; on a failed reopen `open()`
  // has destroyed the controller and told the clients.
  reconnect(callback) {
    const { host, connection } = this;
    const { port } = host.options;
    if (!connection || this.destroyed || this.lost) {
      callback(new Error(`Serial port "${port}" is not available`));
      return;
    }
    if (this.opening) {
      callback(new Error(`Serial port "${port}" is being opened`));
      return;
    }
    log.warn(`Reconnecting serial port "${port}"`);
    this.opening = true;
    host.ready = false;
    host.initialized = false;
    host.jog.end();
    host.streaming.resetFeeder();
    host.clearActionValues();
    // Detach first: events of the port that is closing must not reach the controller (no handleLost)
    connection.removeAllListeners();

    let proceeded = false;
    const proceed = () => {
      if (proceeded) {
        return;
      }
      proceeded = true;
      clearTimeout(timer);
      this.opening = false;
      if (this.destroyed || this.lost) {
        callback(new Error(`Serial port "${port}" is not available`));
        return;
      }
      this.open((err) => {
        if (err) {
          // open() destroyed the controller; nothing of it may stay registered
          store.unset(`controllers[${JSON.stringify(port)}]`);
        }
        callback(err);
      });
    };
    // A port whose close never answers must not stop the reconnect
    const timer = setTimeout(proceed, RECONNECT_CLOSE_TIMEOUT_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    try {
      connection.close(proceed);
    } catch (err) {
      log.debug('Failed to close the serial port for a reconnect:', err);
      proceed();
    }
  }

  // Detaches the listeners of a failed open and releases the half-open port.
  abortOpen(connection) {
    connection.removeListener('data', this.listeners.data);
    connection.removeListener('close', this.listeners.close);
    connection.removeListener('error', this.listeners.error);
    try {
      connection.close(() => {});
    } catch (err) {
      log.debug('Failed to release the serial port after a failed open:', err);
    }
  }

  // @param {function} callback
  // @param {object} [options]
  // @param {string} [options.reason] Why the port closes, announced to the clients (only set when it was not the user's choice).
  close(callback, { reason } = {}) {
    const { host } = this;
    const { port } = host.options;

    // Assertion check
    if (!this.connection) {
      const err = `Serial port "${port}" is not available`;
      callback(new Error(err));
      return;
    }

    // Stop status query
    host.ready = false;

    // Clear initialized flag
    host.initialized = false;

    host.emit('serialport:close', {
      port: port,
      inuse: false,
      ...(reason && { reason }),
    });

    // Emit a change event to all connected sockets
    if (host.engine.io) {
      host.engine.io.emit('serialport:change', {
        port: port,
        inuse: false
      });
    }

    // Detach first: events of a port that is closing (or dead) must not reach the controller again
    const { connection } = this;
    connection.removeAllListeners();

    if (this.isClose()) {
      if (this.lost) {
        // Release what is left of a port that died on its own
        this.releaseConnection(connection);
      }
      callback(null);
      return;
    }

    connection.close(callback);
  }

  releaseConnection(connection) {
    try {
      connection.close(() => {});
    } catch (err) {
      log.debug('Failed to release the serial port:', err);
    }
  }

  destroy() {
    this.destroyed = true;
    const { connection } = this;
    this.connection = null;
    if (connection) {
      // A controller that is destroyed while its port is still held must not keep it
      connection.removeAllListeners?.();
      if (connection.isOpen) {
        this.releaseConnection(connection);
      }
    }
  }
}

export default GrblConnection;
