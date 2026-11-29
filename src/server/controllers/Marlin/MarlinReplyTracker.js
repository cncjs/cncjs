import ReplyTracker from '../ReplyTracker';

class MarlinReplyTracker extends ReplyTracker {
  openQuery = false;

  lastNumber = 0;

  line(line, hidden) {
    if (!line || line.startsWith(';')) {
      return;
    }

    let number;
    if (line.startsWith('N')) {
      const numbered = line.match(/^N(\d+)\s*([GM][^*]*)\*(\d+)$/);
      const checksum = Array.from(line.slice(0, line.indexOf('*')))
        .reduce((value, char) => value ^ char.charCodeAt(0), 0); // eslint-disable-line no-bitwise
      if (!numbered || Number(numbered[1]) !== this.lastNumber + 1 || checksum !== Number(numbered[3])) {
        // Non-sequential numbered input can be silently discarded as a duplicate.
        this.invalidate();
        return;
      }
      number = Number(numbered[1]);
      this.lastNumber = number;
      line = numbered[2];
    }
    // Arbitrary M-codes can print user text, restart, or change protocol.
    const command = line.match(/^\s*(G\d+(?:\.\d+)?|M(?:3|4|5|8|9|105|114|115))(?=[A-Z\s.+-]|$)[A-FH-LN-Z\d\s.+-]*$/i);
    if (!command) {
      this.invalidate();
      return;
    }

    const temperature = /^M105$/i.test(command[1]);
    if (this.phase === 'startup' && /^M115$/i.test(line)) {
      this.openQuery = true;
      return;
    }
    if (this.phase === 'wait-poll') {
      if (!temperature) {
        return;
      }
      this.phase = 'poll-dispatched';
    }
    this.record(hidden, { temperature, number });
  }

  rejectedTemperature() {
    // M105 returns early on an invalid extruder and suppresses the usual ok.
    if (this.phase === 'tracking' && this.pending[0]?.temperature) {
      this.complete(false);
    } else {
      this.invalidate();
    }
  }

  boot() {
    // The open M115 can survive boot as well as the one sent on "start".
    // The first subsequent M105 has a distinctive terminal temperature frame.
    this.start(this.openQuery ? 'wait-poll' : 'tracking');
  }

  ok(res) {
    if (this.phase === 'wait-poll' || (this.phase === 'poll-dispatched' && res)) {
      return [];
    }
    if (this.phase === 'poll-dispatched') {
      this.phase = 'tracking';
    }
    const temperature = !res;
    const owner = this.pending[0];
    if (!owner || (res?.n !== undefined && res.n !== owner.number) || owner.temperature !== temperature) {
      this.invalidate();
      return [];
    }
    return this.complete(res?.raw === 'ok');
  }
}

export default MarlinReplyTracker;
