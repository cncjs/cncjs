/* eslint-env jest */
import { canSimulate } from '../rules';

describe('canSimulate', () => {
  const idle = { workflowState: 'idle', activeState: 'Idle', loaded: true, loading: false };

  it('needs a loaded program and an idle machine', () => {
    expect(canSimulate(idle)).toBe(true);
    expect(canSimulate({ ...idle, activeState: '' })).toBe(true);
    expect(canSimulate({ ...idle, loaded: false })).toBe(false);
    expect(canSimulate({ ...idle, loading: true })).toBe(false);
  });

  it('is off while a job runs or the machine moves', () => {
    expect(canSimulate({ ...idle, workflowState: 'running' })).toBe(false);
    expect(canSimulate({ ...idle, workflowState: 'paused' })).toBe(false);
    for (const activeState of ['Run', 'Hold', 'Jog', 'Door', 'Home']) {
      expect(canSimulate({ ...idle, activeState })).toBe(false);
    }
    expect(canSimulate({ ...idle, activeState: 'Alarm' })).toBe(true);
  });
});
