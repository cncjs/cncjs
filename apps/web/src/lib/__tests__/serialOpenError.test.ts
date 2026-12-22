/* eslint-env jest */
import { PORT_LOCKED, errorCode, openErrorMessage } from '../serialOpenError';

// Interpolates like i18next with the English text as the key
jest.mock('app/lib/i18n', () => ({
  _: (text: string, options: Record<string, string> = {}) => text.replace(/\{\{-? ?(\w+)\}\}/g, (_m, name) => options[name]),
}));

describe('errorCode', () => {
  it('reads the code of a ProtocolError and nothing else', () => {
    expect(errorCode({ code: 'EPORTLOCKED', message: 'x' })).toBe(PORT_LOCKED);
    expect(errorCode({})).toBeNull(); // an Error of an older server arrives as {}
    expect(errorCode('boom')).toBeNull();
    expect(errorCode(null)).toBeNull();
    expect(errorCode(undefined)).toBeNull();
    expect(errorCode({ code: 5 })).toBeNull();
  });
});

describe('openErrorMessage', () => {
  it('says that another program holds the port', () => {
    const message = openErrorMessage('/dev/ttyACM0', PORT_LOCKED);
    expect(message).toContain('/dev/ttyACM0');
    expect(message).toMatch(/already in use by another program/);
  });

  it('keeps the generic message for every other failure', () => {
    expect(openErrorMessage('/dev/ttyACM0', 'ERR_OPEN')).toBe('Error opening serial port \'/dev/ttyACM0\'');
    expect(openErrorMessage('/dev/ttyACM0', null)).toBe('Error opening serial port \'/dev/ttyACM0\'');
  });
});
