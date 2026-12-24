/**
 * @brief Checks whether data consists of exactly one realtime command.
 *
 * Only the whole request counts: one supported realtime character, optionally followed by a single
 * CR, LF or CRLF (a client's line ending). Anything else is not a realtime command: a line,
 * mixed input such as `?G0`, extra line endings, or a character the controller does not support.
 * When the check passes, the command is the first character of the data.
 *
 * @param data - the data a client or the controller wants to write
 * @param realtimeCommands - the realtime characters the controller supports
 * @return true when the data is one supported realtime command, with at most one line ending
 */
export const isRealtimeCommand = (data, realtimeCommands) => {
  if (typeof data !== 'string') {
    return false;
  }

  const match = data.match(/^([\s\S])(?:\r\n|\r|\n)?$/);
  return Boolean(match) && realtimeCommands.includes(match[1]);
};
