/* eslint-env jest */
const loggers = new Map();
const createLogger = () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  verbose: jest.fn(),
  debug: jest.fn(),
  silly: jest.fn(),
});
const logger = (namespace) => {
  if (!loggers.has(namespace)) {
    loggers.set(namespace, createLogger());
  }
  return loggers.get(namespace);
};
logger.loggers = loggers;

module.exports = {
  __esModule: true,
  default: logger,
  getLevel: jest.fn(() => 'info'),
  setLevel: jest.fn(),
};
