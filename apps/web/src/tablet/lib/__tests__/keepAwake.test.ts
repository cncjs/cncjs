/* eslint-env jest */
import { beginActivity, isHoldActive, resetKeepAwakeForTests, setActivity } from '../keepAwake';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  const release = jest.fn(() => Promise.resolve());
  const request = jest.fn(() => Promise.resolve({ release }));
  resetKeepAwakeForTests({ request, isVisible: () => true });
  return { request, release };
};

describe('keepAwake', () => {
  it('requests one lock for overlapping activities and releases after the last one ends', async () => {
    const { request, release } = setup();
    const endHold = beginActivity('hold');
    setActivity('job', true);
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(isHoldActive()).toBe(true);
    endHold();
    expect(isHoldActive()).toBe(false);
    expect(release).not.toHaveBeenCalled();
    setActivity('job', false);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ending twice does not release another activity', async () => {
    const { release } = setup();
    const a = beginActivity('hold');
    beginActivity('hold');
    await flush();
    a();
    a();
    expect(isHoldActive()).toBe(true);
    expect(release).not.toHaveBeenCalled();
  });

  it('releases a lock that arrives after the activity already ended', async () => {
    const { release } = setup();
    beginActivity('hold')();
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does nothing without the API and survives a denied request', async () => {
    resetKeepAwakeForTests(null);
    expect(() => beginActivity('job')()).not.toThrow();
    resetKeepAwakeForTests({ request: () => Promise.reject(new Error('denied')), isVisible: () => true });
    const end = beginActivity('hold');
    await flush();
    expect(() => end()).not.toThrow();
  });

  it('the ui activity (Settings: keep screen awake) holds the lock until it is switched off', async () => {
    const { request, release } = setup();
    setActivity('ui', true);
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    const endHold = beginActivity('hold');
    endHold();
    expect(release).not.toHaveBeenCalled();
    setActivity('ui', false);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
