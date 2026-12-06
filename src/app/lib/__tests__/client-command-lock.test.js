/* eslint-env jest */
import { isJobLockingClientCommands } from '../client-command-lock';

describe('isJobLockingClientCommands', () => {
  test('does not lock while no job is active', () => {
    expect(isJobLockingClientCommands('idle', {})).toBe(false);
    expect(isJobLockingClientCommands('idle', undefined)).toBe(false);
  });

  test('locks while a job is running', () => {
    expect(isJobLockingClientCommands('running', {})).toBe(true);
  });

  test.each([
    ['an operator pause', { hold: true, holdReason: null }],
    ['an M0 pause', { hold: true, holdReason: { data: 'M0' } }],
    ['an error pause', { hold: true, holdReason: { err: 'error:33' } }],
    ['an unknown sender status', undefined],
  ])('locks at %s', (_, senderStatus) => {
    expect(isJobLockingClientCommands('paused', senderStatus)).toBe(true);
  });

  test('does not lock at an M6 pause', () => {
    expect(isJobLockingClientCommands('paused', { hold: true, holdReason: { data: 'M6', msg: 'T2 M6' } })).toBe(false);
  });
});
