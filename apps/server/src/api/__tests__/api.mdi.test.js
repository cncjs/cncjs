/* eslint-env jest */
import settings from '../../config/settings';
import config from '../../services/configstore';
import { create } from '../api.mdi';

jest.mock('../../services/configstore', () => ({
  __esModule: true,
  default: { get: jest.fn(() => []),
set: jest.fn(() => {
 throw new Error('disk full');
}) }
}));

const makeRes = () => {
  const res = { statusCode: 200, payload: undefined };
  res.status = (code) => {
 res.statusCode = code; return res;
};
  res.send = (payload) => {
 res.payload = payload; return res;
};
  return res;
};

test('save failures name the rc file instead of "undefined"', () => {
  settings.rcfile = '/home/u/.cncrc';
  const res = makeRes();
  create({ body: { name: 'n', command: 'G0' } }, res);
  expect(config.set).toHaveBeenCalled();
  expect(res.statusCode).toBe(500);
  expect(res.payload).toMatchObject({ code: 'EIO', message: 'Failed to save "/home/u/.cncrc"', msg: 'Failed to save "/home/u/.cncrc"' });
});
