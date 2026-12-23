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

describe('Feeder sequence', () => {
  let feeder;
  let sent;
  let callback;

  beforeEach(() => {
    feeder = new Feeder({ dataFilter: (line) => (line.startsWith(';') ? '' : line) });
    sent = [];
    callback = jest.fn();
    feeder.on('data', (line) => sent.push(line));
  });

  test('ends when the controller has answered the last command', () => {
    expect(feeder.feedSequence(['; comment', 'G91', 'G38.2 Z-1'], {}, { onEnd: callback })).toBe(true);

    feeder.next();
    feeder.next();
    expect(sent).toEqual(['G91', 'G38.2 Z-1']);
    expect(feeder.isSequenceRunning()).toBe(true);
    expect(callback).not.toHaveBeenCalled();

    feeder.next();
    expect(feeder.isSequenceRunning()).toBe(false);
    expect(callback.mock.calls).toEqual([[null]]);
  });

  test('ends when its last command is a comment', () => {
    feeder.feedSequence(['G91', '; comment'], {}, { onEnd: callback });

    feeder.next();
    feeder.next();

    expect(callback.mock.calls).toEqual([[null]]);
  });

  test('stopSequence discards the rest and reports the reason once', () => {
    feeder.feedSequence(['G91', 'G38.2 Z-1', 'G10 L20 P1 Z0'], {}, { onEnd: callback });
    feeder.next();

    expect(feeder.stopSequence('error:22')).toBe(true);
    feeder.next();
    feeder.reset();

    expect(sent).toEqual(['G91']);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0].message).toBe('error:22');
    expect(feeder.stopSequence('again')).toBe(false);
  });

  test.each(['reset', 'clear'])('%s ends the sequence with an error', (method) => {
    feeder.feedSequence(['G91', 'G90'], {}, { onEnd: callback });
    feeder.next();

    feeder[method]();

    expect(feeder.size()).toBe(0);
    expect(callback.mock.calls[0][0]).toBeInstanceOf(Error);
  });

  test('is refused while the feeder is locked, held or not empty', () => {
    feeder.lock();
    expect(feeder.feedSequence(['G91'], {}, { onEnd: callback })).toBe(false);
    feeder.unlock();

    feeder.hold({ data: 'M0' });
    expect(feeder.feedSequence(['G91'], {}, { onEnd: callback })).toBe(false);
    feeder.unhold();

    feeder.feed(['M5']);
    expect(feeder.feedSequence(['G91'], {}, { onEnd: callback })).toBe(false);
    expect(callback).not.toHaveBeenCalled();
  });

  test('reports each finished command, comments included', () => {
    const onProgress = jest.fn();
    feeder.feedSequence(['G91', '; comment', 'G38.2 Z-1'], {}, { onProgress, onEnd: callback });

    feeder.next();
    expect(onProgress).not.toHaveBeenCalled();
    feeder.next();
    expect(onProgress.mock.calls).toEqual([[1], [2]]);
    feeder.next();

    expect(onProgress.mock.calls).toEqual([[1], [2], [3]]);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('commands queued behind a sequence do not extend it', () => {
    feeder.feedSequence(['G91'], {}, { onEnd: callback });
    feeder.next();
    feeder.feed(['M5']);

    feeder.next();

    expect(callback.mock.calls).toEqual([[null]]);
    expect(sent).toEqual(['G91', 'M5']);
  });
});
