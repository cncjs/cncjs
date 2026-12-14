export const createController = (ControllerClass, options = {}, portWrite) => {
  const writes = [];
  const controller = new ControllerClass({ io: null }, {
    port: '/dev/null',
    baudrate: 115200,
    rtscts: false,
    ...options,
  });
  if (portWrite) {
    controller.connection.port = { isOpen: true, write: portWrite };
    return { controller, writes };
  }
  controller.connection = {
    isOpen: true,
    write: (data, context) => writes.push({ data, context }),
  };
  return { controller, writes };
};
