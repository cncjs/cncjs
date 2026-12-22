import type { JogStartParams, JogStartResult } from '@cncjs-next/shared/protocol';
import { ContinuousJog } from '../continuousJog';
import { WATCHDOG_MS } from '../jogLogic';

type Ack = (error?: unknown, result?: JogStartResult) => void;

const params: JogStartParams = { axes: { y: 1 }, feedrate: 1000, units: 'mm' };

const setup = () => {
  const calls: unknown[][] = [];
  const acks: Ack[] = [];
  let clock = 1000;
  const refused = jest.fn();
  const jog = new ContinuousJog({
    jogStart: (p, a) => {
      calls.push(['start', p]);
      acks.push(a as Ack);
    },
    jogHeartbeat: (id) => {
      calls.push(['beat', id]);
    },
    jogCancelSession: (id) => {
      calls.push(['cancel', id]);
    },
    jogCancel: () => {
      calls.push(['plain']);
    },
  }, refused, () => clock);
  return {
    jog,
    calls,
    refused,
    acks,
    answer: (error?: unknown, result?: JogStartResult) => acks[acks.length - 1](error, result),
    advance: (ms: number) => {
      clock += ms;
    },
  };
};

describe('ContinuousJog', () => {
  test('start sends jog:start, the ack makes it running with a first heartbeat, every tick beats, end cancels by id', () => {
    const t = setup();
    t.jog.start(params);
    expect(t.calls).toEqual([['start', params]]);
    t.answer(null, { id: 'a1' });
    t.advance(100); t.jog.tick();
    t.advance(100); t.jog.tick();
    t.jog.end();
    expect(t.calls).toEqual([['start', params], ['beat', 'a1'], ['beat', 'a1'], ['beat', 'a1'], ['cancel', 'a1']]);
    expect(t.jog.active).toBe(false);
  });

  test('end is idempotent: one cancel per hold', () => {
    const t = setup();
    t.jog.start(params);
    t.answer(null, { id: 'a1' });
    t.jog.end();
    t.jog.end();
    expect(t.calls.filter((c) => c[0] === 'cancel')).toHaveLength(1);
  });

  test('released before the ack: plain jogCancel now, the session is cancelled when its id arrives', () => {
    const t = setup();
    t.jog.start(params);
    t.jog.end();
    expect(t.calls).toEqual([['start', params], ['plain']]);
    t.answer(null, { id: 'late' });
    expect(t.calls).toEqual([['start', params], ['plain'], ['cancel', 'late']]);
  });

  test('ticks before the ack send no heartbeat', () => {
    const t = setup();
    t.jog.start(params);
    t.advance(100); t.jog.tick();
    expect(t.calls).toEqual([['start', params]]);
  });

  test('a tick later than the watchdog ends the jog once and stops the heartbeat', () => {
    const t = setup();
    t.jog.start(params);
    t.answer(null, { id: 'a1' });
    t.advance(100); t.jog.tick();
    t.calls.length = 0;
    t.advance(WATCHDOG_MS + 1); t.jog.tick();
    expect(t.calls).toEqual([['cancel', 'a1']]);
    t.advance(100); t.jog.tick();
    t.jog.end(); // the HoldButton still reports the release
    expect(t.calls).toEqual([['cancel', 'a1']]);
  });

  test('a refused start reports the server error and sends no cancel at release', () => {
    const t = setup();
    t.jog.start(params);
    t.answer({ code: 'ERR_JOG_NOT_ALLOWED', message: 'x' });
    expect(t.refused).toHaveBeenCalledWith({ code: 'ERR_JOG_NOT_ALLOWED', message: 'x' });
    t.advance(100); t.jog.tick();
    t.jog.end();
    expect(t.calls).toEqual([['start', params]]);
  });

  test('the ack of an older hold does not touch a newer one', () => {
    const t = setup();
    t.jog.start(params);
    const oldAnswer = t.acks[0];
    t.jog.end();
    t.jog.start({ ...params, axes: { x: 1 } });
    oldAnswer(null, { id: 'old' });
    t.answer(null, { id: 'new' });
    t.jog.end();
    expect(t.calls).toEqual([
      ['start', params], ['plain'], ['start', { ...params, axes: { x: 1 } }], ['beat', 'new'], ['cancel', 'new'],
    ]);
  });

  test('starting again while active ends the previous hold first', () => {
    const t = setup();
    t.jog.start(params);
    t.answer(null, { id: 'a1' });
    t.jog.start(params);
    expect(t.calls.slice(1, 3)).toEqual([['beat', 'a1'], ['cancel', 'a1']]);
  });
});
