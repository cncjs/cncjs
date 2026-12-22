import deepKeys from 'deep-keys';
import _ from 'lodash';
import config from '../services/configstore';
import { sendNotFound } from './errors';
import { route, v } from './validation';

const CONFIG_KEY = 'state';

const keyQuery = v.object({ key: v.optional(v.path()) });

export const get = route({ query: keyQuery }, (req, res) => {
  const query = req.valid.query;

  if (!query.key) {
    res.send(config.get(CONFIG_KEY));
    return;
  }

  const key = `${CONFIG_KEY}.${query.key}`;
  if (!config.has(key)) {
    sendNotFound(res);
    return;
  }

  const value = config.get(key);
  res.send(value);
});

export const unset = route({ query: keyQuery }, (req, res) => {
  const query = req.valid.query;

  if (!query.key) {
    res.send(config.get(CONFIG_KEY));
    return;
  }

  const key = `${CONFIG_KEY}.${query.key}`;
  if (!config.has(key)) {
    sendNotFound(res);
    return;
  }

  config.unset(key);
  res.send({ err: false });
});

export const set = route({ query: keyQuery, body: v.tree() }, (req, res) => {
  const query = req.valid.query;
  const data = req.valid.body;

  if (query.key) {
    const key = `${CONFIG_KEY}.${query.key}`;
    config.set(key, data);
    res.send({ err: false });
    return;
  }

  deepKeys(data).forEach((key) => {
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
