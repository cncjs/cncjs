import ReplyTracker from '../ReplyTracker';

class SmoothieReplyTracker extends ReplyTracker {
  combineCRLF = true;

  earlyOk = false;

  realtime(byte) {
    return byte === 63 || byte === 25; // '?' and Ctrl-Y on both USB and UART
  }

  line(line, hidden) {
    if (line === 'version') {
      return; // SimpleShell prints the version and axis count, with no ok.
    }
    // Multi-G/M lines can get one ok per command or per line depending on
    // ok_per_line and grbl_mode. Shell commands have their own reply formats.
    const singleGcode = /^(?:G\d+(?:\.\d+)?|M(?:3|4|5|8|9|114)(?!\d))[ A-FH-LN-Z0-9.+-]*$/.test(line);
    // SimpleShell's discrete jog only requests an ok with -r. Continuous
    // jogs (-c) finish with an ok after the stop request.
    const jogWithReply = line.startsWith('$J ') && / -[rRcC](?: |$)/.test(line);
    if (singleGcode || jogWithReply || /^\$[G#H]$/.test(line) || !line) {
      this.record(hidden, { parserState: line === '$G', earlyOk: /^G0*1(?![.\d])/.test(line) });
    } else {
      this.invalidate();
    }
  }

  observe(raw) {
    if (raw === 'Smoothie') {
      // USBSerial flushes RX/TX at detach, and sends Smoothie + ok at attach.
      this.start('greeting');
    } else if (/^Smoothie Running @\d+MHz$/.test(raw)) {
      this.start();
    } else if (!/^\s*(?:CNC Build|NOMSD Build|\d+ axis|NOTICE: This MCU is deprecated.*)\s*$/.test(raw)) {
      this.invalidate();
    }
  }

  error() {
    // G1 can print an early ok, then an execution error for the same line.
    if (this.earlyOk) {
      this.invalidate();
    } else {
      this.complete(false);
    }
  }

  ok() {
    if (this.phase === 'greeting') {
      this.phase = 'tracking';
      return [];
    }
    this.earlyOk = this.pending[0]?.earlyOk;
    return this.complete(true);
  }
}

export default SmoothieReplyTracker;
