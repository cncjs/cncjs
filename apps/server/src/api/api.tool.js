import deepKeys from 'deep-keys';
import _ from 'lodash';
import config from '../services/configstore';
import { sendError } from './errors';
import { route, v } from './validation';

const CONFIG_KEY = 'tool';

export const get = (req, res) => {
  res.send(config.get(CONFIG_KEY));
};

export const set = route({ body: v.tree() }, (req, res) => {
  const data = req.valid.body;
  const keys = deepKeys(data);
  const allowedKeySet = new Set([
    'toolChangePolicy',
    'toolChangeX',
    'toolChangeY',
    'toolChangeZ',
    'toolProbeX',
    'toolProbeY',
    'toolProbeZ',
    'toolProbeCustomCommands',
    'toolProbeCommand',
    'toolProbeDistance',
    'toolProbeFeedrate',
    'touchPlateHeight',
  ]);
  const invalidKeys = keys.filter((key) => !allowedKeySet.has(key));
  if (invalidKeys.length > 0) {
    sendError(res, 400, 'EINVAL', `Invalid keys specified: ${invalidKeys.join(', ')}`, invalidKeys.map((key) => ({ path: `body.${key}`, message: 'is not a tool setting' })));
    return;
  }

  keys.forEach((key) => {
    const oldValue = config.get(`${CONFIG_KEY}.${key}`);
    const newValue = _.get(data, key);

    if (typeof oldValue === 'object' && typeof newValue === 'object') {
      config.set(`${CONFIG_KEY}.${key}`, {
        ...oldValue,
        ...newValue
      });
    } else {
      config.set(`${CONFIG_KEY}.${key}`, newValue);
    }
  });

  res.send({ err: false });
});
