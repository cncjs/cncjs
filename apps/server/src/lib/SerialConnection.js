import { EventEmitter } from 'events';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import logger from './logger';

const log = logger('lib:SerialConnection');

// Bytes that may wait in the write queue of a port. Realtime and line writes are small and flow controlled
// by the sender, so this is only reached when the device stopped reading.
export const MAX_WRITE_BACKLOG = 16 * 1024;

// Validation
const DATABITS = Object.freeze([5, 6, 7, 8]);
const STOPBITS = Object.freeze([1, 2]);
const PARITY = Object.freeze(['none', 'even', 'mark', 'odd', 'space']);
const FLOWCONTROLS = Object.freeze(['rtscts', 'xon', 'xoff', 'xany']);

const defaultSettings = Object.freeze({
  baudRate: 115200,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  rtscts: false,
  xon: false,
  xoff: false,
  xany: false
});

const toIdent = (options) => {
  // Only the path option is required for generating the ident property
  const { path } = { ...options };
  return JSON.stringify({ type: 'serial', path: path });
};

class SerialConnection extends EventEmitter {
    type = 'serial';

    // Readline parser
    parser = null;

    // SerialPort
    port = null;

    writeFilter = (data) => data;

    // Start times of the writes that did not complete yet, oldest first (the port completes them in order)
    pendingWrites = [];

    constructor(options) {
      super();

      const { writeFilter, ...rest } = { ...options };

      if (writeFilter) {
        if (typeof writeFilter !== 'function') {
          throw new TypeError(`"writeFilter" must be a function: ${writeFilter}`);
        }

        this.writeFilter = writeFilter;
      }

      const settings = Object.assign({}, defaultSettings, rest);

      if (settings.port) {
        throw new TypeError('"port" is an unknown option, did you mean "path"?');
      }

      if (!settings.path) {
        throw new TypeError(`"path" is not defined: ${settings.path}`);
      }

      if (settings.baudrate) {
        throw new TypeError('"baudrate" is an unknown option, did you mean "baudRate"?');
      }

      if (typeof settings.baudRate !== 'number') {
        throw new TypeError(`"baudRate" must be a number: ${settings.baudRate}`);
      }

      if (DATABITS.indexOf(settings.dataBits) < 0) {
        throw new TypeError(`"databits" is invalid: ${settings.dataBits}`);
      }

      if (STOPBITS.indexOf(settings.stopBits) < 0) {
        throw new TypeError(`"stopbits" is invalid: ${settings.stopbits}`);
      }

      if (PARITY.indexOf(settings.parity) < 0) {
        throw new TypeError(`"parity" is invalid: ${settings.parity}`);
      }

      FLOWCONTROLS.forEach((control) => {
        if (typeof settings[control] !== 'boolean') {
          throw new TypeError(`"${control}" is not boolean: ${settings[control]}`);
        }
      });

      Object.defineProperties(this, {
        settings: {
          enumerable: true,
          value: settings,
          writable: false
        }
      });
    }

    get ident() {
      return toIdent(this.settings);
    }

    get isOpen() {
      return this.port && this.port.isOpen;
    }

    get isClose() {
      return !this.isOpen;
    }

    // @param {function} callback The error-first callback.
    open(callback) {
      if (this.port) {
        const err = new Error(`Cannot open serial port "${this.settings.path}"`);
        callback(err);
        return;
      }

      const port = new SerialPort({
        ...this.settings,
        autoOpen: false
      });
      const parser = new ReadlineParser({ delimiter: '\n' });

      // The listeners stay on the port for its whole life and only forward while it is the current one. A
      // stream that fails after `close()` (a write that was still queued when the device went away) must
      // never emit an `error` that nobody listens to: that is an uncaught exception.
      const isCurrent = () => this.port === port;
      port.on('open', () => isCurrent() && this.emit('open'));
      port.on('close', (err) => isCurrent() && this.emit('close', err));
      port.on('error', (err) => {
        if (isCurrent()) {
          this.emitError(err);
        } else {
          log.debug('Ignored a serial port error after close:', err && err.message);
        }
      });
      parser.on('data', (data) => isCurrent() && this.emit('data', data));

      this.port = port;
      this.parser = parser;
      port.pipe(parser);

      port.open((err) => {
        if (err) {
          // Nothing of the failed attempt stays behind: the next open starts from scratch
          this.release();
        }
        callback(err);
      });
    }

    // @param {function} callback The error-first callback.
    close(callback) {
      const { port } = this;
      if (!port) {
        const err = new Error(`Cannot close serial port "${this.settings.path}"`);
        callback && callback(err);
        return;
      }

      this.release();
      port.close(callback);
    }

    // Detaches the current port (its listeners keep swallowing late events, see open()).
    release() {
      const { port, parser } = this;
      this.port = null;
      this.pendingWrites = [];
      this.parser = null;
      if (port && parser) {
        port.unpipe(parser);
        parser.removeAllListeners('data');
      }
    }

    // `error` without a listener would throw out of `emit`.
    emitError(err) {
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      } else {
        log.debug('Serial port error without a listener:', err && err.message);
      }
    }

    // How long the oldest write has been waiting for the port to take it (ms), 0 when none does. A device
    // that stopped reading leaves the write unresolved (and everything queued behind it, realtime bytes
    // included): the controller watchdog reports it and the user can reconnect.
    writeStallMs(now = Date.now()) {
      return this.pendingWrites.length > 0 ? Math.max(0, now - this.pendingWrites[0].at) : 0;
    }

    // Returns true when the data was queued. A port that is closed, or whose queue is not draining, takes
    // nothing: a stalled device would otherwise make the write queue grow without bound.
    write(data, context) {
      const { port } = this;
      if (!port || !port.isOpen) {
        return false;
      }

      if (port.writableLength > MAX_WRITE_BACKLOG) {
        const err = new Error(`Serial port "${this.settings.path}" does not accept data (${port.writableLength} bytes waiting)`);
        err.code = 'EWRITESTALL';
        this.emitError(err);
        return false;
      }

      try {
        const pending = { at: Date.now() };
        const list = this.pendingWrites;
        list.push(pending);
        port.write(this.writeFilter(data, context), () => {
          // Completed, or failed (the error event reports that)
          const index = list.indexOf(pending);
          if (index >= 0) {
            list.splice(index, 1);
          }
        });
      } catch (err) {
        this.pendingWrites.pop();
        this.emitError(err);
        return false;
      }
      return true;
    }
}

export { toIdent };
export default SerialConnection;
