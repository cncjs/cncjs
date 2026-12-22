/* eslint-env jest */
import {
  QUICK_COMMANDS,
  canSendText,
  canUseQuickCommand,
  keyboardShift,
  visibleQuickCommands,
  type MachineGate,
} from '../quickCommands';

const gate = (over: Partial<MachineGate> = {}): MachineGate => ({
  isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle', homingEnabled: true, ...over,
});
const chip = (id: string) => QUICK_COMMANDS.find((q) => q.id === id)!;

describe('visibleQuickCommands', () => {
  it('shows $H only when homing is enabled', () => {
    expect(visibleQuickCommands(true).map((q) => q.command)).toContain('$H');
    expect(visibleQuickCommands(false).map((q) => q.command)).not.toContain('$H');
    expect(visibleQuickCommands(null).map((q) => q.command)).not.toContain('$H');
  });
});

describe('canUseQuickCommand', () => {
  it('needs a connection', () => {
    QUICK_COMMANDS.forEach((q) => expect(canUseQuickCommand(q, gate({ isOpen: false }))).toBe(false));
  });

  it('while a program runs only realtime-safe chips stay enabled', () => {
    const running = gate({ workflowState: 'running', activeState: 'Run' });
    expect(QUICK_COMMANDS.filter((q) => canUseQuickCommand(q, running)).map((q) => q.command)).toEqual(['?']);
  });

  it('allows commands while a program is paused (the server only rejects while running)', () => {
    expect(canUseQuickCommand(chip('settings'), gate({ workflowState: 'paused', activeState: 'Hold' }))).toBe(true);
  });

  it('works in Alarm for $X but the origin move needs Idle', () => {
    const alarm = gate({ activeState: 'Alarm' });
    expect(canUseQuickCommand(chip('unlock'), alarm)).toBe(true);
    expect(canUseQuickCommand(chip('origin'), alarm)).toBe(false);
    expect(canUseQuickCommand(chip('origin'), gate())).toBe(true);
    expect(canUseQuickCommand(chip('origin'), gate({ activeState: '' }))).toBe(false);
  });
});

describe('canSendText', () => {
  it('blocks lines while running but lets ? through', () => {
    expect(canSendText({ isOpen: true, workflowState: 'running' }, 'G0 X1')).toBe(false);
    expect(canSendText({ isOpen: true, workflowState: 'running' }, ' ? ')).toBe(true);
    expect(canSendText({ isOpen: true, workflowState: 'idle' }, 'G0 X1')).toBe(true);
    expect(canSendText({ isOpen: false, workflowState: 'idle' }, '?')).toBe(false);
  });
});

describe('keyboardShift', () => {
  it('is zero when the composer is above the keyboard', () => {
    expect(keyboardShift(700, 0, 800)).toBe(0);
  });

  it('moves up by the overlap', () => {
    expect(keyboardShift(1000, 0, 700)).toBe(300);
    expect(keyboardShift(1000, 20, 700)).toBe(280);
  });
});
