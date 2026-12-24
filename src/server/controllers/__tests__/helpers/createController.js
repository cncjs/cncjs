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

/**
 * @brief Makes the connection answer the parser state query ($G) of Grbl and Smoothie at once, without
 *   recording it as a write.
 * @param controller - a controller from createController()
 * @param words - optional; the parser state: { wcs, units, spindle }, e.g. { units: 'G20', spindle: 'M3' }
 */
export const answerParserStateQueries = (controller, words = {}) => {
  const { write } = controller.connection;
  controller.connection.write = (data, context) => {
    if (data !== '$G\n') {
      return write(data, context);
    }
    const { wcs = 'G54', units = 'G21', spindle = 'M5' } = words;
    controller.runner.parse(`[GC:G0 ${wcs} G17 ${units} G90 G94 ${spindle} M9 T${controller.runner.getTool()} F0 S0]`);
    controller.runner.parse('ok');
    return undefined;
  };
};
