export const createController = (ControllerClass, options = {}) => {
  const writes = [];
  const controller = new ControllerClass({ io: null }, {
    port: '/dev/null',
    baudrate: 115200,
    rtscts: false,
    ...options,
  });
  controller.connection = {
    isOpen: true,
    write: (data, context) => writes.push({ data, context }),
    // Raw bytes (realtime commands) are recorded as the characters they encode, plus the bytes
    writeBytes: (bytes) => writes.push({ data: String.fromCharCode(...bytes), bytes: [...bytes] }),
  };
  return { controller, writes };
};
