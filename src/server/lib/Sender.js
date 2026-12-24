/* eslint max-classes-per-file: 0 */
import events from 'events';

export const SP_TYPE_SEND_RESPONSE = 0;
export const SP_TYPE_CHAR_COUNTING = 1;

const noop = () => {};

class SPSendResponse {
    callback = null;

    constructor(options, callback = noop) {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      if (typeof callback === 'function') {
        this.callback = callback;
      }
    }

    process() {
      this.callback && this.callback(this);
    }

    // Send-response keeps one line in flight and counts no buffer space
    retireOldestLine() {
      // Do nothing
    }

    clear() {
      // Do nothing
    }

    get type() {
      return SP_TYPE_SEND_RESPONSE;
    }
}

class SPCharCounting {
    callback = null;

    state = {
      bufferSize: 128, // Defaults to 128
      dataLength: 0,
      queue: [],
      line: ''
    };

    constructor(options, callback = noop) {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }

      // bufferSize
      const bufferSize = Number(options.bufferSize);
      if (bufferSize && bufferSize > 0) {
        this.state.bufferSize = bufferSize;
      }

      if (typeof callback === 'function') {
        this.callback = callback;
      }
    }

    process() {
      this.callback && this.callback(this);
    }

    // Frees the receive buffer space of the oldest line written and not yet answered
    retireOldestLine() {
      if (this.state.queue.length > 0) {
        const lineLength = this.state.queue.shift();
        this.state.dataLength -= lineLength;
      }
    }

    reset() {
      this.state.bufferSize = 128; // Defaults to 128
      this.state.dataLength = 0;
      this.state.queue = [];
      this.state.line = '';
    }

    clear() {
      this.state.dataLength = 0;
      this.state.queue = [];
      this.state.line = '';
    }

    get type() {
      return SP_TYPE_CHAR_COUNTING;
    }

    get bufferSize() {
      return this.state.bufferSize;
    }

    set bufferSize(bufferSize = 0) {
      bufferSize = Number(bufferSize);
      if (!bufferSize) {
        return;
      }

      // The buffer size cannot be reduced below the size of the data within the buffer.
      this.state.bufferSize = Math.max(bufferSize, this.state.dataLength);
    }

    get dataLength() {
      return this.state.dataLength;
    }

    set dataLength(dataLength) {
      this.state.dataLength = dataLength;
    }

    get queue() {
      return this.state.queue;
    }

    set queue(queue) {
      this.state.queue = queue;
    }

    get line() {
      return this.state.line;
    }

    set line(line) {
      this.state.line = line;
    }
}

class Sender extends events.EventEmitter {
    // streaming protocol
    sp = null;

    state = {
      hold: false,
      holdReason: null,
      name: '',
      gcode: '',
      context: {},
      lines: [],
      total: 0,
      sent: 0,
      received: 0,
      startTime: 0,
      finishTime: 0,
      elapsedTime: 0,
      remainingTime: 0
    };

    stateChanged = false;

    dataFilter = null;

    // @param {number} [type] Streaming protocol type. 0 for send-response, 1 for character-counting.
    // @param {object} [options] The options object.
    // @param {number} [options.bufferSize] The buffer size used in character-counting streaming protocol. Defaults to 127.
    // @param {function} [options.dataFilter] A function to be used to handle the data. The function accepts two arguments: The data to be sent to the controller, and the context.
    constructor(type = SP_TYPE_SEND_RESPONSE, options = {}) {
      super();

      if (typeof options.dataFilter === 'function') {
        this.dataFilter = options.dataFilter;
      }

      // character-counting
      if (type === SP_TYPE_CHAR_COUNTING) {
        // Sends lines into the free receive buffer space only; ack() frees a line's space when the
        // line is answered, so next() without a reply (e.g. on Resume) cannot overfill the buffer
        this.sp = new SPCharCounting(options, (sp) => {
          while (!this.state.hold && (this.state.sent < this.state.total)) {
            // A line that did not fit waits in sp.line, already filtered. The filter runs once per
            // line: run again, it would pause again at an M0 or M1 the job has already paused at.
            if (!sp.line) {
              // Remove leading and trailing whitespace from both ends of a string
              sp.line = this.state.lines[this.state.sent].trim();

              if (this.dataFilter) {
                sp.line = this.dataFilter(sp.line, this.state.context) || '';
              }
            }

            // The newline character (\n) consumed the RX buffer space
            if ((sp.line.length > 0) && ((sp.dataLength + sp.line.length + 1) >= sp.bufferSize)) {
              break;
            }

            this.state.sent++;
            this.emit('change');

            if (sp.line.length === 0) {
              this.acknowledgeEmptyLine();
              continue;
            }

            const line = sp.line + '\n';
            sp.line = '';
            sp.dataLength += line.length;
            sp.queue.push(line.length);
            this.emit('data', line, this.state.context);
          }
        });
      }

      // send-response
      if (type === SP_TYPE_SEND_RESPONSE) {
        this.sp = new SPSendResponse(options, (sp) => {
          while (!this.state.hold && (this.state.sent < this.state.total)) {
            // Remove leading and trailing whitespace from both ends of a string
            let line = this.state.lines[this.state.sent].trim();

            if (this.dataFilter) {
              line = this.dataFilter(line, this.state.context) || '';
            }

            this.state.sent++;
            this.emit('change');

            if (line.length === 0) {
              this.acknowledgeEmptyLine();
              continue;
            }

            this.emit('data', line + '\n', this.state.context);
            break;
          }
        });
      }

      this.on('change', () => {
        this.stateChanged = true;
      });
    }

    toJSON() {
      return {
        sp: this.sp.type,
        hold: this.state.hold,
        holdReason: this.state.holdReason,
        name: this.state.name,
        context: this.state.context,
        size: this.state.gcode.length,
        total: this.state.total,
        sent: this.state.sent,
        received: this.state.received,
        startTime: this.state.startTime,
        finishTime: this.state.finishTime,
        elapsedTime: this.state.elapsedTime,
        remainingTime: this.state.remainingTime
      };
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

    // @return {boolean} Returns true on success, false otherwise.
    load(name, gcode = '', context = {}) {
      if (typeof gcode !== 'string' || !gcode) {
        return false;
      }

      const lines = gcode.split('\n')
        .filter(line => (line.trim().length > 0));

      if (this.sp) {
        this.sp.clear();
      }
      this.state.hold = false;
      this.state.holdReason = null;
      this.state.name = name;
      this.state.gcode = gcode;
      this.state.context = context;
      this.state.lines = lines;
      this.state.total = this.state.lines.length;
      this.state.sent = 0;
      this.state.received = 0;
      this.state.startTime = 0;
      this.state.finishTime = 0;
      this.state.elapsedTime = 0;
      this.state.remainingTime = 0;

      this.emit('load', name, gcode, context);
      this.emit('change');

      return true;
    }

    unload() {
      if (this.sp) {
        this.sp.clear();
      }
      this.state.hold = false;
      this.state.holdReason = null;
      this.state.name = '';
      this.state.gcode = '';
      this.state.context = {};
      this.state.lines = [];
      this.state.total = 0;
      this.state.sent = 0;
      this.state.received = 0;
      this.state.startTime = 0;
      this.state.finishTime = 0;
      this.state.elapsedTime = 0;
      this.state.remainingTime = 0;

      this.emit('unload');
      this.emit('change');
    }

    // Tells the sender the oldest unanswered line was answered (ok or error): counts it as received
    // and, in character-counting, frees the receive buffer space it took. Sending more is next()'s job.
    // @return {boolean} Returns true on success, false otherwise.
    ack() {
      if (!this.state.gcode) {
        return false;
      }

      if (this.state.received >= this.state.sent) {
        return false;
      }

      this.state.received++;
      this.sp && this.sp.retireOldestLine();
      this.emit('change');

      return true;
    }

    // Counts a line that is empty after filtering as answered. It is never written, so it takes no
    // receive buffer space and gets no reply.
    // @return {boolean} Returns true on success, false otherwise.
    acknowledgeEmptyLine() {
      if (this.state.received >= this.state.sent) {
        return false;
      }

      this.state.received++;
      this.emit('change');

      return true;
    }

    // Tells the sender to send more data: as many lines as fit into the space that answered lines
    // have freed (character-counting), or the next line (send-response).
    // @return {boolean} Returns true on success, false otherwise.
    next() {
      if (!this.state.gcode) {
        return false;
      }

      const now = new Date().getTime();

      if (this.state.total > 0 && this.state.sent === 0) {
        this.state.startTime = now;
        this.state.finishTime = 0;
        this.state.elapsedTime = 0;
        this.state.remainingTime = 0;
        this.emit('start', this.state.startTime);
        this.emit('change');
      }

      if (this.sp) {
        this.sp.process();
      }

      // Elapsed Time
      this.state.elapsedTime = now - this.state.startTime;

      // Make a 1 second delay before estimating the remaining time
      if (this.state.elapsedTime >= 1000 && this.state.received > 0) {
        const timePerCode = this.state.elapsedTime / this.state.received;
        this.state.remainingTime = (timePerCode * this.state.total - this.state.elapsedTime);
      }

      if (this.state.received >= this.state.total) {
        if (this.state.finishTime === 0) {
          // avoid issue 'end' multiple times
          this.state.finishTime = now;
          this.emit('end', this.state.finishTime);
          this.emit('change');
        }
      }

      return true;
    }

    // Rewinds the internal array pointer.
    // @return {boolean} Returns true on success, false otherwise.
    rewind() {
      if (!this.state.gcode) {
        return false;
      }

      if (this.sp) {
        this.sp.clear();
      }
      this.state.hold = false; // clear hold off state
      this.state.holdReason = null;
      this.state.sent = 0;
      this.state.received = 0;
      this.emit('change');

      return true;
    }

    // Checks if there are any state changes. It also clears the stateChanged flag.
    // @return {boolean} Returns true on state changes, false otherwise.
    peek() {
      const stateChanged = this.stateChanged;
      this.stateChanged = false;
      return stateChanged;
    }
}

export default Sender;
