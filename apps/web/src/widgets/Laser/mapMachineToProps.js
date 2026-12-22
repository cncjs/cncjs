import { GRBL } from '../../constants';

const mapMachineToProps = (machine) => {
  const { type, raw, settingsRaw } = machine.controller;
  const base = {
    machineIsOpen: machine.connection.isOpen,
    port: machine.connection.port,
    controllerType: type
  };

  if (type === GRBL) {
    const overrides = machine.status ? machine.status.overrides : null;
    return {
      ...base,
      grblSpindleOverride: overrides ? overrides.spindle : undefined
    };
  }

  // Marlin, Smoothie and TinyG are fed from the untouched controller payloads
  return {
    ...base,
    controllerState: raw,
    controllerSettings: settingsRaw
  };
};

export default mapMachineToProps;
