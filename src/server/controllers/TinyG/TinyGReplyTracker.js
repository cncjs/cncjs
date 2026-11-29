import ReplyTracker from '../ReplyTracker';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Revision 1 has three integers on g2core. TinyG AVR adds a decimal
// checksum of the bytes preceding its comma, optionally nesting f inside r.
const validFooter = (raw, footer) => {
  if (!Array.isArray(footer) || footer[0] !== 1 || footer[1] > 255 ||
      !footer.every(value => Number.isSafeInteger(value) && value >= 0)) {
    return false;
  }
  if (footer.length === 3) {
    return true;
  }
  if (footer.length !== 4 || !/,\s*\d+\s*\]\s*\}+\s*$/.test(raw)) {
    return false;
  }
  let hash = 0;
  for (const byte of Buffer.from(raw.slice(0, raw.lastIndexOf(',')))) {
    hash = (Math.imul(31, hash) + byte) >>> 0; // eslint-disable-line no-bitwise
  }
  return hash % 9999 === footer[3];
};

const isReport = data => {
  if (!isObject(data) || !Object.keys(data).length) {
    return false;
  }
  return Object.entries(data).every(([key, value]) => (
    (['sr', 'prb'].includes(key) && isObject(value)) ||
    (['qr', 'qi', 'qo'].includes(key) && Number.isInteger(value))
  ));
};

const initSetting = /^\{(?:ej:1|jv:4|qv:1|sv:1|si:200|(?:spe|spd|spc|sps|com|cof):n|sr:\{[a-z0-9:,]+\})\}$/;
const gcode = /^(?:N\d+\s*)?(?:G\d+(?:\.\d+)?|M0*[34589](?!\d))[ A-FH-LN-Z0-9.+-]*$/i;
const query = /^\{\s*("?)(sys|qr|sr|mt|pwr|prb)\1\s*:\s*(?:n|null|"")\s*\}$/;

class TinyGReplyTracker extends ReplyTracker {
  realtime(byte) {
    if (byte === 37 || ((byte === 33 || byte === 126) && this.fragment)) {
      // Flush may discard queued commands immediately, before any newline.
      this.invalidate();
    }
    return !this.fragment && (byte === 33 || byte === 126);
  }

  line(line, hidden) {
    if (!line) {
      return;
    }
    const key = line.match(query)?.[2];
    if (this.phase === 'startup' || this.phase === 'wait-settings') {
      if (initSetting.test(line)) {
        return;
      }
      if (this.phase === 'wait-settings' && key === 'sys') {
        this.phase = 'settings-dispatched';
      } else {
        this.invalidate();
        return;
      }
    }

    if (key) {
      // g2core can dispatch JSON controls ahead of buffered G-code.
      if (this.pending.some(owner => !owner.key) || (key === 'sys' && this.pending.some(owner => owner.key === key))) {
        this.invalidate();
        return;
      }
    } else if (!gcode.test(line)) {
      // This includes text/verbosity changes, job kill, flush and active comments.
      this.invalidate();
      return;
    }
    const numbered = line.match(/^N(\d+)/i);
    this.record(hidden, { key, number: numbered && Number(numbered[1]), length: line.length + 1 });
  }

  frame(raw, data) {
    if (this.phase === 'uncertain') {
      return [];
    }
    const body = data?.r;
    if (!isObject(body)) {
      if (!isReport(data)) {
        this.invalidate();
      }
      return [];
    }

    // Duplicate envelope/footer names are ambiguous after JSON.parse.
    const responseNames = raw.match(/"r"\s*:/g) || [];
    const footerNames = raw.match(/"f"\s*:/g) || [];
    const footer = 'f' in data ? data.f : body.f;
    if (responseNames.length !== ('r' in body ? 2 : 1) || footerNames.length !== 1 ||
        ('f' in body && footer?.length !== 4) ||
        !Object.keys(data).every(key => key === 'r' || key === 'f') ||
        !validFooter(raw, footer)) {
      this.invalidate();
      return [];
    }

    if (body.msg && Number.isFinite(body.fv) && Number.isFinite(body.fb)) {
      if (footer[1] === 15 && body.msg === 'Loading configs from EEPROM') {
        this.start('wait-settings');
      } else if (body.msg !== 'SYSTEM READY' ||
                 (this.phase !== 'startup' && this.phase !== 'wait-settings')) {
        // SYSTEM READY is also printed on reconnect and by help. It cannot establish sync.
        this.invalidate();
      }
      return [];
    }

    // Only the response to the post-boot system settings query establishes
    // both the ordered boundary and non-silent JSON mode. Later writes are
    // already queued behind it, including the remaining initialization queries.
    if (this.phase === 'startup' || this.phase === 'wait-settings') {
      return [];
    }
    if (this.phase === 'settings-dispatched') {
      if (!body.sys) {
        return [];
      }
      const { ej, jv } = body.sys;
      if (footer[1] !== 0 || ej !== 1 || ![1, 2, 3, 4, 5].includes(jv)) {
        this.invalidate();
        return [];
      }
      this.phase = 'tracking';
    }

    const owner = this.pending[0];
    const number = body.n ?? body.r?.n;
    if (!owner || footer[1] === 15 || (number !== undefined && number !== owner.number) ||
        (owner.key ? !(owner.key in body) : footer[2] !== owner.length)) {
      this.invalidate();
      return [];
    }
    // Check the original frame too: JSON.parse collapses duplicate keys.
    const empty = /^\s*\{\s*"r"\s*:\s*\{\s*\}\s*,\s*"f"\s*:\s*\[[\d\s,]+\]\s*\}\s*$/.test(raw) ||
      /^\s*\{\s*"r"\s*:\s*\{\s*"f"\s*:\s*\[[\d\s,]+\]\s*\}\s*\}\s*$/.test(raw);
    return this.complete(footer[1] === 0 && empty);
  }
}

export default TinyGReplyTracker;
