// Payload of the `change` message that tells the embedded page which port/controller is connected
export const buildChangePayload = ({ port, controllerType }) => ({
  port: port,
  controller: controllerType
});

export const mapMachineToProps = (machine) => ({
  port: machine.connection.port,
  controllerType: machine.connection.controllerType
});
