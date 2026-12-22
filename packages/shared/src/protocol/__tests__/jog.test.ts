import {
  COMMAND_NAMES,
  COMMAND_SUPPORT,
  JOG_ERROR_CODES,
  type Command,
  type CommandArgs,
  type JogStartParams,
} from '..';

describe('jog dead-man protocol', () => {
  test('jog:start, jog:heartbeat and jog:cancel are implemented commands for Grbl only', () => {
    ['jog:start', 'jog:heartbeat', 'jog:cancel'].forEach((name) => {
      expect(COMMAND_NAMES).toContain(name);
    });
    expect(COMMAND_SUPPORT['jog:start']).toEqual(['Grbl']);
    expect(COMMAND_SUPPORT['jog:heartbeat']).toEqual(['Grbl']);
    expect(COMMAND_SUPPORT['jog:cancel']).toEqual(['Grbl']);
  });

  test('argument tuples type-check', () => {
    const params: JogStartParams = { axes: { x: -1, y: 0, z: 1 }, feedrate: 500, units: 'in' };
    const start: CommandArgs<'jog:start'> = [params, (_err, result) => result?.id];
    const beat: CommandArgs<'jog:heartbeat'> = [{ id: 'a' }];
    const cancel: Command = { cmd: 'jog:cancel', args: [{ id: 'a' }] };
    expect(start[0].feedrate).toBe(500);
    expect(beat[0].id).toBe('a');
    expect(cancel.cmd).toBe('jog:cancel');

    // @ts-expect-error direction must be -1, 0 or 1
    const bad: JogStartParams = { axes: { x: 2 }, feedrate: 1 };
    // @ts-expect-error only x, y and z are Grbl jog axes
    const worse: JogStartParams = { axes: { a: 1 }, feedrate: 1 };
    expect([bad, worse]).toHaveLength(2);
  });

  test('error codes of the acknowledgement', () => {
    expect(JOG_ERROR_CODES).toEqual([
      'ERR_JOG_NOT_ALLOWED', 'ERR_JOG_INVALID', 'ERR_JOG_LIMIT', 'ERR_JOG_STOPPING', 'ERR_JOG_BUSY',
    ]);
  });
});
