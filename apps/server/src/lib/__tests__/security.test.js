/* eslint-env jest */
import { ensureSecret, isLoopbackHost, isOpenWithoutUsers } from '../security';

const makeConfig = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    get: jest.fn((key) => data[key]),
    set: jest.fn((key, value) => {
 data[key] = value;
})
  };
};

describe('ensureSecret', () => {
  test('generates and persists a random 256-bit hex secret for new installs', () => {
    const config = makeConfig();
    const secret = ensureSecret(config);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(config.set).toHaveBeenCalledWith('secret', secret);
    expect(ensureSecret(makeConfig())).not.toBe(secret);
  });

  test('keeps an existing secret untouched', () => {
    const config = makeConfig({ secret: '$2a$10$legacysalt' });
    expect(ensureSecret(config)).toBe('$2a$10$legacysalt');
    expect(config.set).not.toHaveBeenCalled();
  });
});

describe('startup exposure check', () => {
  test.each([
    ['127.0.0.1', true], ['127.1.2.3', true], ['localhost', true], ['::1', true],
    ['0.0.0.0', false], ['192.168.1.5', false], ['::', false], [undefined, false], ['', false]
  ])('isLoopbackHost(%j) = %s', (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });

  test('warns only for non-loopback hosts without users', () => {
    expect(isOpenWithoutUsers({ host: '0.0.0.0', users: [] })).toBe(true);
    expect(isOpenWithoutUsers({ host: undefined, users: undefined })).toBe(true);
    expect(isOpenWithoutUsers({ host: '127.0.0.1', users: [] })).toBe(false);
    expect(isOpenWithoutUsers({ host: '0.0.0.0', users: [{ id: 'x' }] })).toBe(false);
  });
});
