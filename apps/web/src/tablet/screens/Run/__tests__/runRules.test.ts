/* eslint-env jest */
import { runEnable, startBlocker, type RunInputs } from '../lib/runRules';

const base: RunInputs = {
  isOpen: true,
  controllerType: 'Grbl',
  activeState: 'Idle',
  workflowState: 'idle',
  loaded: true,
  loading: false,
};

describe('runEnable', () => {
  it('allows Start, Open and Unload for a loaded program on an idle machine', () => {
    const r = runEnable(base);
    expect(r).toMatchObject({ start: true, open: true, unload: true, pause: false, resume: false, stop: false, overrides: true });
  });

  it('refuses Start without a file, while loading and when the machine is not Idle', () => {
    expect(runEnable({ ...base, loaded: false }).start).toBe(false);
    expect(runEnable({ ...base, loading: true }).start).toBe(false);
    expect(runEnable({ ...base, loading: true }).open).toBe(false);
    for (const activeState of ['Alarm', 'Hold', 'Door', 'Home', 'Jog', 'Check', 'Sleep', 'Run', '']) {
      expect(runEnable({ ...base, activeState }).start).toBe(false);
    }
  });

  it('while running only Pause and Stop work, Stop asks first', () => {
    const r = runEnable({ ...base, workflowState: 'running', activeState: 'Run' });
    expect(r).toMatchObject({ start: false, pause: true, resume: false, stop: true, stopNeedsConfirm: true, open: false, unload: false });
  });

  it('while paused Resume and Stop work, Stop is one tap', () => {
    const r = runEnable({ ...base, workflowState: 'paused', activeState: 'Hold' });
    expect(r).toMatchObject({ start: false, pause: false, resume: true, stop: true, stopNeedsConfirm: false });
  });

  it('never resumes out of Alarm but still allows stopping', () => {
    const r = runEnable({ ...base, workflowState: 'paused', activeState: 'Alarm' });
    expect(r.resume).toBe(false);
    expect(r.stop).toBe(true);
  });

  it('disables everything but nothing dangerous when offline or not Grbl', () => {
    for (const input of [{ ...base, isOpen: false }, { ...base, controllerType: 'Marlin' }]) {
      const r = runEnable({ ...input, workflowState: 'running' });
      expect(r).toMatchObject({ open: false, start: false, pause: false, resume: false, stop: false, overrides: false });
    }
  });
});

describe('startBlocker', () => {
  it('names the first thing in the way', () => {
    expect(startBlocker({ ...base, isOpen: false })).toBe('offline');
    expect(startBlocker({ ...base, controllerType: 'Smoothie' })).toBe('unsupported');
    expect(startBlocker({ ...base, workflowState: 'running' })).toBe('busy');
    expect(startBlocker({ ...base, loaded: false })).toBe('noFile');
    expect(startBlocker({ ...base, activeState: 'Alarm' })).toBe('notIdle');
    expect(startBlocker(base)).toBeNull();
  });
});
