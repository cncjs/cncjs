// A serial port that another program holds open: serialport's `flock` is refused ("Error Resource temporarily
// unavailable Cannot lock port") or the device node is busy.
const PORT_LOCKED = /cannot lock port|resource temporarily unavailable|device or resource busy|\bEBUSY\b|\bEAGAIN\b/i;

/** Code of the wire error for a failed `open`: `EPORTLOCKED` when another program holds the port. */
export const EPORTLOCKED = 'EPORTLOCKED';

/**
 * Converts an error into a plain, JSON-serializable `ProtocolError` (`{ code, message }`, see
 * `@cncjs-next/shared/protocol`). An `Error` instance has no enumerable own properties and arrives
 * as `{}` on the client, so acknowledgements, `serialport:error` and `task:error` carry this instead.
 *
 * @param {Error|string|object} err
 * @param {string} [fallbackCode]
 * @returns {{code: string, message: string}}
 */
export const toWireError = (err, fallbackCode = 'ERR_UNKNOWN') => {
  let code = (err && err.code !== undefined && err.code !== null) ? String(err.code) : fallbackCode;
  const message = (err && typeof err === 'object' && 'message' in err) ? String(err.message) : String(err);
  if (fallbackCode === 'ERR_OPEN' && (code === 'ERR_OPEN' || code === 'EBUSY' || code === 'EAGAIN') && PORT_LOCKED.test(message)) {
    code = EPORTLOCKED;
  }
  return { code, message };
};

/**
 * The error argument of an acknowledgement as it may travel to a client: nothing stays nothing, an
 * error that is already a `{code, message}` object of plain strings stays as is, anything else
 * (an `Error`, a string, a number) becomes a `ProtocolError`.
 */
export const toAckError = (err, fallbackCode = 'ERR_UNKNOWN') => {
  if (!err) {
    return err;
  }
  if (typeof err === 'object' && !(err instanceof Error) && typeof err.code === 'string' && typeof err.message === 'string') {
    return err;
  }
  return toWireError(err, fallbackCode);
};

/**
 * Wraps an acknowledgement callback of a client so that its error argument is always a `ProtocolError`.
 * Controllers keep calling `callback(new Error(...))`; only what crosses the socket is converted.
 */
export const wireAck = (callback) => (err, ...rest) => callback(toAckError(err), ...rest);

export default toWireError;
