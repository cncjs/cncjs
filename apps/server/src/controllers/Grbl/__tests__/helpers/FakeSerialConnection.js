/* eslint-env jest */
import { EventEmitter } from 'events';

// A scriptable stand-in for lib/SerialConnection. It mirrors the parts of the
// real class that GrblController depends on:
//   - `isOpen` is `port && port.isOpen` and `port` stays set after a failed open
//     (so a retry fails with "Cannot open serial port", like the real class)
//   - `write()` runs the controller-supplied `writeFilter` before the bytes
//     reach the "wire"
//   - `removeAllListeners()` is inherited from EventEmitter
//
// Every byte that reaches the wire is recorded in `wire`. Tests drive the
// device side with `receive()` (one Grbl line) and `lose()` (unplug).
export default class FakeSerialConnection extends EventEmitter {
  static instances = [];

  type = 'serial';

  port = null;

  wire = [];

  openCalls = 0;

  closeCalls = 0;

  // Set to an Error before calling open() to make the next open fail.
  nextOpenError = null;

  writeFilter = (data) => data;

  // How long the oldest write has been waiting (a test sets it to model a stalled port).
  stalledMs = 0;

  constructor(options = {}) {
    super();
    const { writeFilter, ...settings } = options;
    if (writeFilter) {
      this.writeFilter = writeFilter;
    }
    this.settings = settings;
    FakeSerialConnection.instances.push(this);
  }

  // Like the real class: an `error` that nobody listens to is dropped, never thrown.
  emit(name, ...args) {
    if (name === 'error' && this.listenerCount('error') === 0) {
      return false;
    }
    return super.emit(name, ...args);
  }

  get isOpen() {
    return this.port && this.port.isOpen;
  }

  get isClose() {
    return !this.isOpen;
  }

  open(callback) {
    this.openCalls++;
    if (this.port) {
      callback(new Error(`Cannot open serial port "${this.settings.path}"`));
      return;
    }
    this.port = {
      isOpen: false,
      set: jest.fn(() => Promise.resolve()),
    };
    if (this.nextOpenError) {
      const err = this.nextOpenError;
      this.nextOpenError = null;
      callback(err);
      return;
    }
    this.port.isOpen = true;
    callback();
  }

  close(callback) {
    this.closeCalls++;
    if (!this.port) {
      callback && callback(new Error(`Cannot close serial port "${this.settings.path}"`));
      return;
    }
    this.port.isOpen = false;
    this.port = null;
    callback && callback(null);
  }

  writeStallMs() {
    return this.stalledMs;
  }

  write(data, context) {
    if (!this.port) {
      return;
    }
    this.wire.push(this.writeFilter(data, context));
  }

  // Device -> host: one line as the ReadlineParser would deliver it (no newline).
  receive(line) {
    this.emit('data', line);
  }

  // The USB cable was pulled: the port closes underneath the controller.
  lose(err) {
    if (this.port) {
      this.port.isOpen = false;
    }
    this.emit('close', err);
  }
}
