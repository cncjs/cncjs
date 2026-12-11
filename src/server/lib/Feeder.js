import { ensureArray } from 'ensure-type';
import events from 'events';

class Feeder extends events.EventEmitter {
  state = {
    locked: false,
    hold: false,
    holdReason: null,
    queue: [],
    pending: false,
    changed: false,
  };

  dataFilter = null;

  // @param {object} [options] The options object.
  // @param {function} [options.dataFilter] A function to be used to handle the data. The function accepts two arguments: The data to be sent to the controller, and the context.
  constructor(options) {
    super();

    if (typeof options.dataFilter === 'function') {
      this.dataFilter = options.dataFilter;
    }

    this.on('change', () => {
      this.state.changed = true;
    });
  }

  toJSON() {
    return {
      locked: this.state.locked,
      hold: this.state.hold,
      holdReason: this.state.holdReason,
      queue: this.state.queue.length,
      pending: this.state.pending,
      changed: this.state.changed,
    };
  }

  /**
   * @brief Stops the feeder from accepting and sending commands, e.g. while a job owns the controller's input.
   *
   * Independent of hold(): a held feeder still accepts commands, a locked one does not.
   * reset() and unhold() do not unlock it.
   */
  lock() {
    if (this.state.locked) {
      return;
    }

    this.state.locked = true;
    this.emit('change');
  }

  /**
   * @brief Lets the feeder accept commands again and send them, subject to hold().
   */
  unlock() {
    if (!this.state.locked) {
      return;
    }

    this.state.locked = false;
    this.emit('change');
  }

  /**
   * @brief Checks whether the feeder is locked.
   * @return true while the feeder neither accepts nor sends commands
   */
  isLocked() {
    return this.state.locked;
  }

  /**
   * @brief Adds commands to the queue.
   * @param data - the command or commands to add
   * @param context - the context associated with the commands
   * @return false when the feeder is locked and nothing was added, true otherwise
   */
  feed(data, context = {}) {
    if (this.isLocked()) {
      return false;
    }

    // Clear pending state when the feeder queue is empty
    if (this.state.queue.length === 0) {
      this.state.pending = false;
    }

    data = ensureArray(data);
    if (data.length > 0) {
      const queueItems = data.map(command => ({
        command,
        context,
      }));
      this.state.queue = this.state.queue.concat(queueItems);
      this.emit('change');
    }

    return true;
  }

  hold(reason) {
    if (this.state.hold) {
      return;
    }
    this.state.hold = true;
    this.state.holdReason = reason;
    this.emit('hold');
    this.emit('change');
  }

  unhold() {
    if (!this.state.hold) {
      return;
    }
    this.state.hold = false;
    this.state.holdReason = null;
    this.emit('unhold');
    this.emit('change');
  }

  clear() {
    this.state.queue = [];
    this.state.pending = false;
    this.emit('change');
  }

  reset() {
    this.state.hold = false;
    this.state.holdReason = null;
    this.state.queue = [];
    this.state.pending = false;
    this.emit('change');
  }

  size() {
    return this.state.queue.length;
  }

  /**
   * @brief Sends the next queued command, unless the feeder is held or locked.
   * @return false when the feeder is locked; otherwise whether a command is pending
   */
  next() {
    if (this.isLocked()) {
      return false;
    }

    while (!this.state.hold && this.state.queue.length > 0) {
      let { command, context } = this.state.queue.shift();

      if (this.dataFilter) {
        command = this.dataFilter(command, context) || '';
        if (!command) { // Ignore blank lines
          continue;
        }
      }

      this.state.pending = true;
      this.emit('data', command, context);
      this.emit('change');
      break;
    }

    // Clear pending state when the feeder queue is empty
    if (this.state.queue.length === 0) {
      this.state.pending = false;
    }

    return this.state.pending;
  }

  isPending() {
    return this.state.pending;
  }

  // Returns true if any state have changes
  peek() {
    const changed = this.state.changed;
    this.state.changed = false;
    return changed;
  }
}

export default Feeder;
