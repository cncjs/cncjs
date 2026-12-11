/* eslint-env jest */
import Feeder from '../Feeder';

describe('Feeder lock', () => {
  let feeder;
  let onData;

  beforeEach(() => {
    feeder = new Feeder({});
    onData = jest.fn();
    feeder.on('data', onData);
  });

  test('is unlocked by default', () => {
    expect(feeder.isLocked()).toBe(false);
  });

  test('rejects new commands while locked', () => {
    feeder.lock();

    expect(feeder.feed(['M5'])).toBe(false);
    expect(feeder.size()).toBe(0);
  });

  test('does not send queued commands while locked', () => {
    feeder.feed(['M5']);
    feeder.lock();
    feeder.next();

    expect(onData).not.toHaveBeenCalled();
    expect(feeder.size()).toBe(1);
  });

  test('reset clears commands without unlocking', () => {
    feeder.feed(['M5']);
    feeder.hold();
    feeder.lock();
    feeder.reset();

    expect(feeder.isLocked()).toBe(true);
    expect(feeder.size()).toBe(0);
    expect(feeder.state.hold).toBe(false);
  });

  test('unhold does not unlock the feeder', () => {
    feeder.hold();
    feeder.lock();
    feeder.unhold();

    expect(feeder.isLocked()).toBe(true);
  });

  test('accepts commands after unlocking', () => {
    feeder.lock();
    feeder.unlock();

    expect(feeder.feed(['M5'])).toBe(true);

    feeder.next();

    expect(onData).toHaveBeenCalledWith('M5', {});
  });

  test('publishes lock state', () => {
    feeder.lock();

    expect(feeder.toJSON().locked).toBe(true);
  });
});
