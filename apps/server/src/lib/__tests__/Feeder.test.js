/* eslint-env jest */
import Feeder from '../Feeder';

const collect = (feeder) => {
  const sent = [];
  feeder.on('data', (line) => sent.push(line));
  return sent;
};

describe('Feeder (default)', () => {
  it('clears pending as soon as the queue is empty, so single lines are not serialized', () => {
    const feeder = new Feeder({});
    const sent = collect(feeder);
    feeder.feed(['A']);
    feeder.next();
    expect(feeder.isPending()).toBe(false);
    feeder.feed(['B']);
    feeder.next();
    expect(sent).toEqual(['A', 'B']);
  });
});

describe('Feeder with waitForAck', () => {
  it('stays pending after the last queued line until the reply (next) finds nothing to send', () => {
    const feeder = new Feeder({ waitForAck: true });
    const sent = collect(feeder);
    feeder.feed(['A']);
    feeder.next();
    expect(sent).toEqual(['A']);
    expect(feeder.isPending()).toBe(true);

    feeder.feed(['B']); // a caller checks isPending() before next(), so B waits
    expect(feeder.isPending()).toBe(true);
    expect(sent).toEqual(['A']);

    feeder.next(); // reply to A
    expect(sent).toEqual(['A', 'B']);
    expect(feeder.isPending()).toBe(true);

    feeder.next(); // reply to B
    expect(feeder.isPending()).toBe(false);
  });

  it('reset() and clear() drop the wait', () => {
    const feeder = new Feeder({ waitForAck: true });
    feeder.feed(['A']);
    feeder.next();
    feeder.reset();
    expect(feeder.isPending()).toBe(false);
    feeder.feed(['B']);
    feeder.next();
    feeder.clear();
    expect(feeder.isPending()).toBe(false);
  });

  it('does not stay pending when the filter swallows every remaining line', () => {
    const feeder = new Feeder({ waitForAck: true, dataFilter: (line) => (line.startsWith('%') ? '' : line) });
    const sent = collect(feeder);
    feeder.feed(['A', '%x']);
    feeder.next();
    feeder.next(); // reply to A: '%x' is swallowed, nothing sent
    expect(sent).toEqual(['A']);
    expect(feeder.isPending()).toBe(false);
  });
});

describe('Feeder#dropQueued', () => {
  it('removes matching queued lines only and reports a change', () => {
    const feeder = new Feeder({});
    feeder.feed(['$J=X1', 'G4 P1', '$J=X2']);
    feeder.peek();
    feeder.dropQueued((command) => command.startsWith('$J='));
    expect(feeder.size()).toBe(1);
    expect(feeder.peek()).toBe(true);
    feeder.dropQueued(() => false);
    expect(feeder.peek()).toBe(false);
  });
});

describe('Feeder change flag (feeder:status)', () => {
  it('flags a change when the reply to the last line clears pending, so clients see the feeder idle again', () => {
    const feeder = new Feeder({ waitForAck: true });
    feeder.feed(['A']);
    feeder.next();
    expect(feeder.isPending()).toBe(true);
    feeder.peek(); // the status poller reads and clears the flag

    feeder.next(); // reply to A, nothing left
    expect(feeder.isPending()).toBe(false);
    expect(feeder.peek()).toBe(true);
    expect(feeder.peek()).toBe(false);

    feeder.next(); // idle feeder: no change
    expect(feeder.peek()).toBe(false);
  });
});
