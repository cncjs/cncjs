import get from 'lodash/get';
import { GRBL, MARLIN, SMOOTHIE, TINYG } from '../../constants';

const mapMachineToProps = (machine) => {
  const { type, raw } = machine.controller;
  const base = {
    machineIsOpen: machine.connection.isOpen,
    port: machine.connection.port,
    controllerType: type,
    workflowState: machine.workflow.state
  };

  if (type === GRBL) {
    return {
      ...base,
      grblActiveState: machine.status ? machine.status.activeState : undefined,
      modalSpindle: machine.modal ? machine.modal.spindle : '',
      modalCoolant: machine.modal ? machine.modal.coolant : ''
    };
  }

  // Marlin, Smoothie and TinyG are fed from the untouched controller payload
  let modal;
  if (type === MARLIN) {
    modal = get(raw, 'modal');
  } else if (type === SMOOTHIE) {
    modal = get(raw, 'parserstate.modal');
  } else if (type === TINYG) {
    modal = get(raw, 'sr.modal');
  }
  return {
    ...base,
    controllerState: raw,
    modalSpindle: (modal && modal.spindle) || '',
    modalCoolant: (modal && modal.coolant) || ''
  };
};

export default mapMachineToProps;
