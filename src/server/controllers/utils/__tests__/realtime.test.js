/* eslint-env jest */
import { isRealtimeCommand } from '../realtime';

const COMMANDS = ['?', '!', '~', '\x18', '\x85', '\x91'];

describe('isRealtimeCommand', () => {
  test.each([
    ['?'],
    ['?\n'],
    ['?\r'],
    ['?\r\n'],
    ['\x91'],
    ['\x91\n'],
    ['\x18'],
  ])('accepts %j', (data) => {
    expect(isRealtimeCommand(data, COMMANDS)).toBe(true);
  });

  test.each([
    ['', 'empty input'],
    ['\n', 'a line ending alone'],
    ['?\n\n', 'extra line endings'],
    ['?\r\n\n', 'extra line endings after CRLF'],
    ['\n?', 'a leading line ending'],
    ['?G0', 'mixed input'],
    ['G0?', 'a realtime character inside a line'],
    ['??', 'two realtime characters'],
    ['\x9e', 'an unsupported extended ASCII character'],
    ['$G', 'a line command'],
    [null, 'no string'],
    [undefined, 'no data'],
  ])('rejects %j (%s)', (data) => {
    expect(isRealtimeCommand(data, COMMANDS)).toBe(false);
  });
});
