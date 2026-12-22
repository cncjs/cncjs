/**
 * The part of a write context that is announced to clients with `serialport:write`.
 *
 * The feeder's context is the expression context (positions, modal state, G-code
 * parameters, ...), which clients neither need nor should receive on every line (B10).
 * Clients use `source` (who wrote) and `__sender__` (the widget that wrote, so that it can
 * skip its own echo).
 *
 * @param {object} [context] The context passed with the write.
 * @param {string} source One of the `WRITE_SOURCE_*` constants.
 * @returns {{source: string, __sender__?: *}}
 */
const buildWriteEventContext = (context, source) => {
  const { __sender__ } = { ...context };
  return __sender__ === undefined ? { source } : { __sender__, source };
};

export default buildWriteEventContext;
