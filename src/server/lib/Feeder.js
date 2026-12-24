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

  // The command written last, until the controller answers it: next() is called on the answer
  currentCommand = null;

  // The running sequence: { finishedCommands, totalCommands, onProgress, onEnd }, or null
  sequence = null;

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

  /**
   * @brief Queues commands that belong together: the controller must answer each one before the next is
   *   sent, and when one fails the rest is not sent (see stopSequence()). The feeder must be empty.
   * @param data - the commands
   * @param context - the context associated with the commands
   * @param onProgress - called with the number of finished commands each time one has finished
   * @param onEnd - called once: with null when the controller has answered every command, or with
   *   an Error when the sequence was stopped or discarded
   * @return false when nothing was queued because the feeder is locked or not empty, true otherwise
   */
  feedSequence(data, context, { onProgress = () => {}, onEnd }) {
    if (this.isLocked() || this.isSequenceRunning() || this.state.hold || this.state.queue.length > 0) {
      return false;
    }

    this.state.pending = false;
    this.sequence = { finishedCommands: 0, totalCommands: data.length, onProgress, onEnd };
    this.state.queue = data.map(command => ({
      command,
      context,
      isSequenceCommand: true,
    }));
    this.emit('change');

    return true;
  }

  /**
   * @brief Checks whether a sequence is running.
   * @return true from feedSequence() until the controller has answered the last command of the
   *   sequence, or the sequence was stopped
   */
  isSequenceRunning() {
    return this.sequence !== null;
  }

  /**
   * @brief Stops the running sequence: its unsent commands are discarded.
   * @param reason - what went wrong, for the onEnd callback of the sequence
   * @return false when no sequence is running, true otherwise
   */
  stopSequence(reason) {
    if (!this.isSequenceRunning()) {
      return false;
    }

    const { onEnd } = this.sequence;
    this.sequence = null;
    this.reset();
    onEnd(new Error(reason));

    return true;
  }

  /**
   * @brief Counts a command of the sequence as finished, and ends the sequence after its last one.
   */
  finishSequenceCommand() {
    if (!this.isSequenceRunning()) {
      return;
    }

    const { onProgress, onEnd, totalCommands } = this.sequence;
    this.sequence.finishedCommands += 1;
    const { finishedCommands } = this.sequence;
    if (finishedCommands === totalCommands) {
      this.sequence = null;
    }
    onProgress(finishedCommands);
    if (finishedCommands === totalCommands) {
      onEnd(null);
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
    if (this.stopSequence('The sequence was stopped before it had finished.')) {
      return;
    }

    this.currentCommand = null;
    this.state.queue = [];
    this.state.pending = false;
    this.emit('change');
  }

  reset() {
    if (this.stopSequence('The sequence was stopped before it had finished.')) {
      return;
    }

    this.currentCommand = null;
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

    if (this.currentCommand?.isSequenceCommand) {
      this.finishSequenceCommand();
    }
    this.currentCommand = null;

    while (!this.state.hold && this.state.queue.length > 0) {
      const item = this.state.queue.shift();
      let { command, context } = item;

      if (this.dataFilter) {
        command = this.dataFilter(command, context) || '';
        if (!command) { // Ignore blank lines
          if (item.isSequenceCommand) {
            this.finishSequenceCommand();
          }
          continue;
        }
      }

      this.state.pending = true;
      this.currentCommand = item;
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
