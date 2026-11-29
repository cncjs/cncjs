// Display metadata only. A FIFO is meaningful only after a firmware boundary
// and while the transport delivers ordered, lossless terminal responses.
class ReplyTracker {
  phase = 'startup';

  pending = [];

  fragment = '';

  hidden = true;

  origin = null;

  previousCR = false;

  invalidate() {
    this.phase = 'uncertain';
    this.pending = [];
    this.fragment = '';
    this.hidden = true;
    this.previousCR = false;
    this.origin = null;
  }

  start(phase = 'tracking') {
    if (this.phase !== 'startup' || this.fragment) {
      this.invalidate();
      return;
    }
    this.phase = phase;
  }

  write(data, context, origin = {}) {
    if (this.phase === 'uncertain') {
      return;
    }

    // Observe the bytes SerialPort writes for a string (UTF-8).
    for (const byte of Buffer.from(data)) {
      if (this.realtime(byte)) {
        continue;
      }
      // Only direct socket writes can identify the producer across calls.
      // Internal writes have distinct origins even if their flags agree.
      if (this.fragment && this.origin !== origin) {
        this.hidden = false;
      }
      if (byte === 13 || byte === 10) {
        if (!(this.combineCRLF && this.previousCR && byte === 10)) {
          this.line(this.fragment, this.hidden && context?.echo === false);
        }
        this.previousCR = byte === 13;
        this.fragment = '';
        this.origin = null;
        this.hidden = true;
      } else if (byte < 32 || byte > 126 || this.fragment.length >= 1024) {
        // Editing/control bytes and overlong lines differ between firmwares.
        this.invalidate();
      } else {
        this.previousCR = false;
        this.origin = origin;
        this.fragment += String.fromCharCode(byte);
        this.hidden = this.hidden && context?.echo === false;
      }
      if (this.phase === 'uncertain') {
        return;
      }
    }
  }

  realtime() {
    return false;
  }

  record(hidden, details) {
    if (this.phase === 'startup' || this.pending.length >= 1024) {
      // Startup races may straddle the RX reset. An unresponsive port can
      // also accumulate writes indefinitely. Abandon the entire sequence.
      this.invalidate();
      return;
    }
    this.pending.push({ hidden, ...details });
  }

  parserStateReport() {
    const owner = this.pending[0];
    if (!owner?.parserState || owner.reported) {
      this.invalidate();
      return;
    }
    owner.reported = true;
  }

  complete(printableSuccess) {
    if (this.phase === 'uncertain') {
      return [];
    }
    const owner = this.pending.shift();
    if (!owner || (printableSuccess && owner.parserState && !owner.reported)) {
      this.invalidate();
    }

    // Preserve the argument count of existing one-argument read events.
    return (this.phase === 'tracking' && owner?.hidden && printableSuccess) ? [{ echo: false }] : [];
  }
}

export default ReplyTracker;
