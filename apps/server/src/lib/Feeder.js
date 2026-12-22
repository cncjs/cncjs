import { ensureArray } from 'ensure-type';
import events from 'events';

class Feeder extends events.EventEmitter {
  state = {
    hold: false,
    holdReason: null,
    queue: [],
    pending: false,
    changed: false,
  };

  // The last line that was emitted, i.e. the one the pending reply belongs to
  lastSent = '';

  dataFilter = null;

  waitForAck = false;

  // @param {object} [options] The options object.
  // @param {function} [options.dataFilter] A function to be used to handle the data. The function accepts two arguments: The data to be sent to the controller, and the context.
  // @param {boolean} [options.waitForAck] Keep `pending` set after the last queued line was emitted, until the next `next()` call (made on the controller's reply) finds nothing to send. Without it (default) `pending` is cleared as soon as the queue is empty, so single lines are not serialized.
  constructor(options) {
    super();

    this.waitForAck = !!options.waitForAck;

    if (typeof options.dataFilter === 'function') {
      this.dataFilter = options.dataFilter;
    }

    this.on('change', () => {
      this.state.changed = true;
    });
  }

  toJSON() {
    return {
      hold: this.state.hold,
      holdReason: this.state.holdReason,
      queue: this.state.queue.length,
      pending: this.state.pending,
      changed: this.state.changed,
    };
  }

  // @param {string[]} data The data to be added to the queue.
  // @param {object} [context] The context associated with the data.
  feed(data, context = {}) {
    // Clear pending state when the feeder queue is empty
    if (this.state.queue.length === 0 && !this.waitForAck) {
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

  // Removes the queued (not yet sent) lines for which `predicate(command, context)` is true.
  dropQueued(predicate) {
    const queue = this.state.queue.filter(({ command, context }) => !predicate(command, context));
    if (queue.length !== this.state.queue.length) {
      this.state.queue = queue;
      this.emit('change');
    }
  }

  // Stops waiting for the reply to the last line when `predicate(lastSent)` holds (the controller dropped the
  // line, so the reply never comes). Returns true when the wait was released.
  releasePending(predicate) {
    if (!this.state.pending || !predicate(this.lastSent)) {
      return false;
    }
    this.state.pending = false;
    this.emit('change');
    return true;
  }

  size() {
    return this.state.queue.length;
  }

  next() {
    let emitted = false;
    while (!this.state.hold && this.state.queue.length > 0) {
      let { command, context } = this.state.queue.shift();

      if (this.dataFilter) {
        command = this.dataFilter(command, context) || '';
        if (!command) { // Ignore blank lines
          continue;
        }
      }

      this.state.pending = true;
      this.lastSent = command;
      emitted = true;
      this.emit('data', command, context);
      this.emit('change');
      break;
    }

    // Clear pending state when the feeder queue is empty (with waitForAck: when nothing was sent,
    // i.e. the reply to the last line has arrived)
    if (this.state.queue.length === 0 && !(this.waitForAck && emitted)) {
      const wasPending = this.state.pending;
      this.state.pending = false;
      if (wasPending) {
        // the last reply arrived: let clients (`feeder:status`) see that the feeder is idle again
        this.emit('change');
      }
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
