/* eslint-env jest */
import store from '../../store';
import { upload } from '../api.gcode';

const PORT = '/dev/ttyUSB0';

const makeRes = () => {
  const res = { statusCode: 200, payload: undefined };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (payload) => {
    res.payload = payload;
    return res;
  };
  return res;
};

const makeController = (programChange) => ({
  checkProgramChange: jest.fn(() => programChange),
  command: jest.fn((cmd, name, gcode, context, callback) => callback(null, { name })),
});

describe('api.gcode upload', () => {
  afterEach(() => {
    store.clear();
  });

  test('a refused upload answers 409 and leaves the program loaded', () => {
    const reason = 'Refused upload "b.gcode": a program is active. Stop the program before loading or unloading one.';
    const controller = makeController({ allowed: false, reason });
    store.set(`controllers["${PORT}"]`, controller);
    const res = makeRes();

    upload({ body: { port: PORT, name: 'b.gcode', gcode: 'G0 X1' } }, res);

    expect(controller.checkProgramChange).toHaveBeenCalledWith('upload "b.gcode"');
    expect(controller.command).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(409);
    expect(res.payload).toEqual({ msg: reason });
  });

  test('an allowed upload loads the program', () => {
    const controller = makeController({ allowed: true });
    store.set(`controllers["${PORT}"]`, controller);
    const res = makeRes();

    upload({ body: { port: PORT, name: 'b.gcode', gcode: 'G0 X1' } }, res);

    expect(controller.command).toHaveBeenCalledWith('gcode:load', 'b.gcode', 'G0 X1', {}, expect.any(Function));
    expect(res.statusCode).toBe(200);
    expect(res.payload).toEqual({ name: 'b.gcode' });
  });
});
