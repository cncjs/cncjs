import { GRBL } from '../../constants';

const mapMachineToProps = (machine) => {
  const { type, raw, settingsRaw } = machine.controller;
  const isGrbl = type === GRBL;
  // Modal groups are only known once the first parser state ($G) arrived
  const hasParserState = isGrbl && !!(raw && raw.parserstate);
  return {
    machineIsOpen: machine.connection.isOpen,
    openControllerType: machine.connection.controllerType,
    port: machine.connection.port,
    controllerType: type,
    // Raw payloads are shown as is in the controller info modal
    controllerState: isGrbl ? raw : undefined,
    controllerSettings: isGrbl ? settingsRaw : undefined,
    status: isGrbl ? machine.status : null,
    modalGroups: hasParserState ? machine.modal : null
  };
};

export default mapMachineToProps;
