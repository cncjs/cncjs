/* eslint-env jest */
import { STATE_TONES, canFeedHold, canResume, isJogAllowed, toneForState } from '../stateTone';

const grbl = (activeState: string) => ({ isOpen: true, controllerType: 'Grbl', activeState });

describe('toneForState', () => {
  it.each([
    ['Idle', 'idle'], ['Run', 'run'], ['Hold', 'hold'], ['Jog', 'jog'], ['Alarm', 'alarm'],
    ['Door', 'door'], ['Home', 'home'], ['Check', 'check'], ['Sleep', 'sleep'],
  ])('maps Grbl %s to %s', (state, tone) => {
    expect(toneForState(grbl(state))).toBe(tone);
  });

  it('shows offline when not connected, whatever the last state was', () => {
    expect(toneForState({ isOpen: false, controllerType: 'Grbl', activeState: 'Run' })).toBe('offline');
  });

  it('shows offline while connected but no status report arrived, and for unknown states', () => {
    expect(toneForState(grbl(''))).toBe('offline');
    expect(toneForState(grbl('Teapot'))).toBe('offline');
  });

  it('flags non-Grbl controllers as unsupported', () => {
    expect(toneForState({ isOpen: true, controllerType: 'Marlin', activeState: '' })).toBe('unsupported');
  });

  it('every mapped tone is a known tone', () => {
    ['Idle', 'Run', 'Hold', 'Jog', 'Alarm', 'Door', 'Home', 'Check', 'Sleep'].forEach((s) => {
      expect(STATE_TONES).toContain(toneForState(grbl(s)));
    });
  });
});

describe('motion guards', () => {
  it('allows jogging only on a connected Grbl that is Idle or Jog', () => {
    expect(isJogAllowed(grbl('Idle'))).toBe(true);
    expect(isJogAllowed(grbl('Jog'))).toBe(true);
    ['Run', 'Hold', 'Alarm', 'Door', 'Home', 'Check', 'Sleep', ''].forEach((s) => {
      expect(isJogAllowed(grbl(s))).toBe(false);
    });
    expect(isJogAllowed({ isOpen: false, controllerType: 'Grbl', activeState: 'Idle' })).toBe(false);
    expect(isJogAllowed({ isOpen: true, controllerType: 'Marlin', activeState: 'Idle' })).toBe(false);
  });

  it('feed hold applies to Run and Jog, resume to Hold and Door', () => {
    expect(canFeedHold('Run')).toBe(true);
    expect(canFeedHold('Jog')).toBe(true);
    expect(canFeedHold('Idle')).toBe(false);
    expect(canResume('Hold')).toBe(true);
    expect(canResume('Door')).toBe(true);
    expect(canResume('Run')).toBe(false);
  });
});
