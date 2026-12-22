/* eslint-env jest */
import { INITIAL_HOLD_STATE, reduceHold, type HoldEvent, type HoldState } from '../holdMachine';
import { HoldController } from '../HoldController';

const run = (events: HoldEvent[]) => {
  let state: HoldState = INITIAL_HOLD_STATE;
  const effects: string[] = [];
  events.forEach((event) => {
    const t = reduceHold(state, event);
    state = t.state;
    if (t.effect) {
      effects.push(t.effect.kind === 'end' ? `end:${t.effect.reason}` : 'start');
    }
  });
  return { state, effects };
};

describe('reduceHold', () => {
  it('starts on down and ends on up of the same pointer', () => {
    expect(run([{ type: 'down', source: 1 }, { type: 'up', source: 1 }]).effects).toEqual(['start', 'end:release']);
  });

  it.each([
    ['cancel', { type: 'cancel', source: 1 }, 'end:cancel'],
    ['lost-capture', { type: 'lost-capture', source: 1 }, 'end:lost-capture'],
    ['blur', { type: 'blur' }, 'end:blur'],
    ['hidden', { type: 'hidden' }, 'end:hidden'],
    ['disabled', { type: 'disabled' }, 'end:disabled'],
    ['unmount', { type: 'unmount' }, 'end:unmount'],
  ] as Array<[string, HoldEvent, string]>)('ends on %s', (_name, endEvent, expected) => {
    const { effects, state } = run([{ type: 'down', source: 1 }, endEvent]);
    expect(effects).toEqual(['start', expected]);
    expect(state.phase).toBe('idle');
  });

  it('fires end exactly once when several end events follow each other', () => {
    const { effects } = run([
      { type: 'down', source: 1 },
      { type: 'up', source: 1 },
      { type: 'lost-capture', source: 1 }, // the browser fires this after pointerup
      { type: 'blur' },
      { type: 'hidden' },
      { type: 'unmount' },
    ]);
    expect(effects).toEqual(['start', 'end:release']);
  });

  it('ignores end events while idle', () => {
    expect(run([{ type: 'up', source: 1 }, { type: 'blur' }, { type: 'cancel', source: 2 }]).effects).toEqual([]);
  });

  it('does not restart or lose the hold when a second pointer touches down', () => {
    const { effects, state } = run([
      { type: 'down', source: 1 },
      { type: 'down', source: 2 },
      { type: 'up', source: 2 }, // not ours
    ]);
    expect(effects).toEqual(['start']);
    expect(state).toEqual({ phase: 'holding', source: 1 });
  });

  it('can start again after an end', () => {
    expect(run([
      { type: 'down', source: 1 }, { type: 'up', source: 1 },
      { type: 'down', source: 3 }, { type: 'cancel', source: 3 },
    ]).effects).toEqual(['start', 'end:release', 'start', 'end:cancel']);
  });
});

describe('HoldController', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const setup = (repeatMs?: number) => {
    const onHoldStart = jest.fn();
    const onHoldEnd = jest.fn();
    const onHoldRepeat = jest.fn();
    const controller = new HoldController({ onHoldStart, onHoldEnd, onHoldRepeat }, { repeatMs });
    return { controller, onHoldStart, onHoldEnd, onHoldRepeat };
  };

  it('calls start and end once each', () => {
    const { controller, onHoldStart, onHoldEnd } = setup();
    controller.dispatch({ type: 'down', source: 7 });
    controller.dispatch({ type: 'down', source: 8 });
    controller.dispatch({ type: 'up', source: 7 });
    controller.dispatch({ type: 'lost-capture', source: 7 });
    expect(onHoldStart).toHaveBeenCalledTimes(1);
    expect(onHoldEnd).toHaveBeenCalledTimes(1);
    expect(onHoldEnd).toHaveBeenCalledWith('release');
  });

  it('repeats while held and stops repeating on end', () => {
    const { controller, onHoldRepeat } = setup(100);
    controller.dispatch({ type: 'down', source: 1 });
    jest.advanceTimersByTime(350);
    expect(onHoldRepeat).toHaveBeenCalledTimes(3);
    controller.dispatch({ type: 'hidden' });
    jest.advanceTimersByTime(1000);
    expect(onHoldRepeat).toHaveBeenCalledTimes(3);
  });

  it('does not repeat without repeatMs', () => {
    const { controller, onHoldRepeat } = setup();
    controller.dispatch({ type: 'down', source: 1 });
    jest.advanceTimersByTime(5000);
    expect(onHoldRepeat).not.toHaveBeenCalled();
  });

  it('ends an active hold on unmount and uses the latest callbacks', () => {
    const { controller, onHoldEnd } = setup();
    const latest = jest.fn();
    controller.dispatch({ type: 'down', source: 1 });
    controller.update({ onHoldEnd: latest });
    controller.dispatch({ type: 'unmount' });
    controller.dispatch({ type: 'unmount' });
    expect(onHoldEnd).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledWith('unmount');
  });
});
