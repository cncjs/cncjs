import { SMOOTHIE } from '../../constants';

// The runner payloads are handed to the widget untouched, `{}` stands in until the first one arrived
// (what the old controller lib kept as its default). Shared constants keep the props shallow-equal.
const EMPTY = Object.freeze({});

const mapMachineToProps = (machine) => {
  const { type, raw, settingsRaw } = machine.controller;
  const isOwn = type === SMOOTHIE;
  return {
    machineIsOpen: machine.connection.isOpen,
    openControllerType: machine.connection.controllerType,
    port: machine.connection.port,
    controllerType: type,
    controllerState: (isOwn && raw) || EMPTY,
    controllerSettings: (isOwn && settingsRaw) || EMPTY
  };
};

export default mapMachineToProps;
