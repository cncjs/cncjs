/* eslint-env jest */
import { toWireError, toAckError, wireAck } from '../wire-error';

describe('toWireError', () => {
  it('keeps code and message of an Error and survives JSON', () => {
    const err = Object.assign(new Error('busy'), { code: 'EBUSY' });
    expect(JSON.parse(JSON.stringify(toWireError(err)))).toEqual({ code: 'EBUSY', message: 'busy' });
  });

  it('falls back to the given code and handles strings and nullish values', () => {
    expect(toWireError(new Error('x'), 'ERR_OPEN')).toEqual({ code: 'ERR_OPEN', message: 'x' });
    expect(toWireError('boom')).toEqual({ code: 'ERR_UNKNOWN', message: 'boom' });
    expect(toWireError(null)).toEqual({ code: 'ERR_UNKNOWN', message: 'null' });
  });
});

describe('toWireError: a port held by another program', () => {
  it.each([
    'Error Resource temporarily unavailable Cannot lock port',
    'Error Device or resource busy Cannot open /dev/ttyACM0',
    'Cannot lock port',
  ])('maps a failed open ("%s") to EPORTLOCKED', (message) => {
    expect(toWireError(new Error(message), 'ERR_OPEN')).toEqual({ code: 'EPORTLOCKED', message });
    expect(toWireError(Object.assign(new Error(message), { code: 'EBUSY' }), 'ERR_OPEN').code).toBe('EPORTLOCKED');
  });

  it('keeps other open errors and the codes of other fallbacks', () => {
    expect(toWireError(new Error('Error No such file or directory, cannot open /dev/nope'), 'ERR_OPEN').code).toBe('ERR_OPEN');
    expect(toWireError(Object.assign(new Error('x'), { code: 'EACCES' }), 'ERR_OPEN').code).toBe('EACCES');
    expect(toWireError(new Error('Cannot lock port')).code).toBe('ERR_UNKNOWN');
    expect(toWireError({ code: 'EBUSY', message: 'Serial port "/dev/x" is being opened' }, 'ERR_OPEN').code).toBe('EBUSY');
  });
});

describe('toAckError / wireAck', () => {
  test('nothing stays nothing', () => {
    expect(toAckError(null)).toBeNull();
    expect(toAckError(undefined)).toBeUndefined();
    expect(toAckError(false)).toBe(false);
    expect(toAckError('')).toBe('');
  });

  test('a {code, message} object of strings is passed through untouched', () => {
    const err = { code: 'EFOO', message: 'bar' };
    expect(toAckError(err)).toBe(err);
  });

  test('an Error, a string or a malformed object becomes a ProtocolError', () => {
    expect(toAckError(new Error('boom'))).toEqual({ code: 'ERR_UNKNOWN', message: 'boom' });
    expect(toAckError(Object.assign(new Error('x'), { code: 'ENOENT' }))).toEqual({ code: 'ENOENT', message: 'x' });
    expect(toAckError('plain')).toEqual({ code: 'ERR_UNKNOWN', message: 'plain' });
    expect(toAckError({ code: 5, message: 'n' })).toEqual({ code: '5', message: 'n' });
    expect(toAckError(true)).toEqual({ code: 'ERR_UNKNOWN', message: 'true' });
  });

  test('wireAck converts the error and forwards the rest', () => {
    const callback = jest.fn();
    wireAck(callback)(new Error('boom'), { success: false }, 3);
    expect(callback).toHaveBeenCalledWith({ code: 'ERR_UNKNOWN', message: 'boom' }, { success: false }, 3);
    wireAck(callback)(null, { ok: 1 });
    expect(callback).toHaveBeenLastCalledWith(null, { ok: 1 });
    wireAck(callback)();
    expect(callback).toHaveBeenLastCalledWith(undefined);
  });

  test('the converted error survives JSON, an Error does not', () => {
    expect(JSON.parse(JSON.stringify(toAckError(new Error('boom'))))).toEqual({ code: 'ERR_UNKNOWN', message: 'boom' });
    expect(JSON.parse(JSON.stringify(new Error('boom')))).toEqual({});
  });
});
