import get from 'lodash/get';
import includes from 'lodash/includes';
import {
  GRBL,
  GRBL_ACTIVE_STATE_IDLE,
  GRBL_ACTIVE_STATE_RUN,
  MARLIN,
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_IDLE,
  SMOOTHIE_ACTIVE_STATE_RUN,
  TINYG,
  TINYG_MACHINE_STATE_READY,
  TINYG_MACHINE_STATE_STOP,
  TINYG_MACHINE_STATE_END,
  TINYG_MACHINE_STATE_RUN,
  WORKFLOW_STATE_RUNNING
} from '../../constants';

// Whether the macro buttons may be clicked at all (the workflow state is checked separately)
export const canClickMacro = (machine) => {
  const port = machine.connection.port;
  const workflowState = machine.workflow.state;
  const { type: controllerType, raw: controllerState } = machine.controller;

  if (!port) {
    return false;
  }
  if (workflowState === WORKFLOW_STATE_RUNNING) {
    return false;
  }
  if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
    return false;
  }
  if (controllerType === GRBL) {
    const activeState = machine.status ? machine.status.activeState : undefined;
    if (!includes([GRBL_ACTIVE_STATE_IDLE, GRBL_ACTIVE_STATE_RUN], activeState)) {
      return false;
    }
  }
  if (controllerType === MARLIN) {
    // Marlin does not have machine state
  }
  if (controllerType === SMOOTHIE) {
    const activeState = get(controllerState, 'status.activeState');
    if (!includes([SMOOTHIE_ACTIVE_STATE_IDLE, SMOOTHIE_ACTIVE_STATE_RUN], activeState)) {
      return false;
    }
  }
  if (controllerType === TINYG) {
    const machineState = get(controllerState, 'sr.machineState');
    const states = [
      TINYG_MACHINE_STATE_READY,
      TINYG_MACHINE_STATE_STOP,
      TINYG_MACHINE_STATE_END,
      TINYG_MACHINE_STATE_RUN
    ];
    if (!includes(states, machineState)) {
      return false;
    }
  }

  return true;
};

export const mapMachineToProps = (machine) => ({
  canClick: canClickMacro(machine),
  workflowState: machine.workflow.state
});
