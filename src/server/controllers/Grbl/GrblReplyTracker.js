import ReplyTracker from '../ReplyTracker';

class GrblReplyTracker extends ReplyTracker {
  realtime(byte) {
    if (byte === 24 && this.phase === 'tracking') {
      // Grbl clears RX before the next startup banner. Any line dispatched
      // between Ctrl-X and that banner makes the boundary ambiguous.
      this.invalidate();
      this.phase = 'startup';
      return true;
    }
    return byte === 63 || byte === 33 || byte === 126 || byte > 127;
  }

  line(line, hidden) {
    // These system commands can reset Grbl instead of completing normally.
    const command = line.replace(/\s/g, '').toUpperCase();
    if (/^\$(?:C|RST=)/.test(command)) {
      this.invalidate();
      return;
    }
    // Grbl acknowledges each CR and LF, including empty/comment lines.
    this.record(hidden, { parserState: command === '$G' });
  }
}

export default GrblReplyTracker;
