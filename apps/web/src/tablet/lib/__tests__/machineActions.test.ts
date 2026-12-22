/* eslint-env jest */
import {
  MACHINE_ACTIONS, canUseMachineAction, isMachineActionHighlighted, needsMachineActionConfirm,
  type MachineActionGate,
} from '../machineActions';

const gate = (over: Partial<MachineActionGate> = {}): MachineActionGate => ({
  isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle', homingEnabled: true, ...over,
});

describe('canUseMachineAction', () => {
  it.each(MACHINE_ACTIONS)('%s is allowed in Idle and Alarm', (action) => {
    expect(canUseMachineAction(action, gate({ activeState: 'Idle' }))).toBe(true);
    expect(canUseMachineAction(action, gate({ activeState: 'Alarm' }))).toBe(true);
  });

  it.each(MACHINE_ACTIONS)('%s is off when not connected or not Grbl', (action) => {
    expect(canUseMachineAction(action, gate({ isOpen: false }))).toBe(false);
    expect(canUseMachineAction(action, gate({ controllerType: 'Marlin' }))).toBe(false);
  });

  it.each(['Run', 'Hold', 'Jog', 'Door', 'Home', 'Sleep', 'Check', ''])('is off while the machine is "%s"', (state) => {
    MACHINE_ACTIONS.forEach((action) => {
      expect(canUseMachineAction(action, gate({ activeState: state }))).toBe(false);
    });
  });

  it.each(['running', 'paused'])('is off while the workflow is %s', (workflowState) => {
    MACHINE_ACTIONS.forEach((action) => {
      expect(canUseMachineAction(action, gate({ workflowState }))).toBe(false);
    });
  });

  it('homing needs $22=1, the other two do not', () => {
    const noHoming = gate({ homingEnabled: false });
    expect(canUseMachineAction('home', noHoming)).toBe(false);
    expect(canUseMachineAction('sleep', noHoming)).toBe(true);
    expect(canUseMachineAction('unlock', noHoming)).toBe(true);
  });
});

describe('confirmation and highlight', () => {
  it('home and sleep ask first, unlock does not', () => {
    expect(needsMachineActionConfirm('home')).toBe(true);
    expect(needsMachineActionConfirm('sleep')).toBe(true);
    expect(needsMachineActionConfirm('unlock')).toBe(false);
  });

  it('only unlock in Alarm is highlighted', () => {
    expect(isMachineActionHighlighted('unlock', 'Alarm')).toBe(true);
    expect(isMachineActionHighlighted('unlock', 'Idle')).toBe(false);
    expect(isMachineActionHighlighted('home', 'Alarm')).toBe(false);
    expect(isMachineActionHighlighted('sleep', 'Alarm')).toBe(false);
  });
});
