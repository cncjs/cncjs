// Which lines Smoothie answers with a reply (`ok`, `ok - ignored`, `error` or `rs`), for the
// reply accounting of manual writes. Smoothie hands every line to GcodeDispatch and SimpleShell
// (on_console_line_received() in both, Smoothieware edge):
// - GcodeDispatch answers every line except those starting with `$` or a lowercase letter: an
//   empty line, a comment, G-code (G, M, T, S, N) and any other uppercase line (`ok - ignored`).
// - SimpleShell answers `$G`, `$#` and `$H` with `ok`, `$X` only while Smoothie is halted (Alarm),
//   `$J` only with `-r` or, once the continuous jog ends, with `-c`; `$I` and `$S` get no reply,
//   any other `$` command an error.
// - Lowercase lines are console commands (suspend, resume, version, ...): Smoothie answers them
//   with no reply. An unknown console command gets `error:Unsupported command - <word>` from
//   SimpleShell; the controller recognizes that text and credits it to no line
//   (isUnknownConsoleCommandError()). GcodeDispatch never writes it.

/**
 * @brief Tells whether Smoothie answers a line with a reply.
 * @param line - the line, without its line ending
 * @param isHalted - true while Smoothie is halted (Alarm)
 * @return true if Smoothie answers the line
 */
export const producesReply = (line, { isHalted = false } = {}) => {
  const text = String(line);

  if (text.length === 0) {
    return true;
  }

  if (text[0] === '$' && text.length >= 2) {
    switch (text[1]) {
    case 'G':
    case '#':
    case 'H':
      return true;
    case 'I':
    case 'S':
      return false;
    case 'X':
      return isHalted;
    case 'J':
      // -r: answer once the jog is planned; -c: answer once the continuous jog has stopped
      return /\s-[rRcC](\s|$)/.test(text);
    default:
      return true; // error:Invalid statement
    }
  }

  // A console command
  if (/^[a-z]/.test(text)) {
    return false;
  }

  return true;
};

export default producesReply;

/**
 * @brief Tells whether a reply is SimpleShell's answer to an unknown console command, which no
 *   line waits for (console commands get no reply otherwise).
 * @param raw - the reply line
 * @return true for `error:Unsupported command - <word>`
 */
export const isUnknownConsoleCommandError = (raw) => /^error:Unsupported command - /.test(String(raw));
