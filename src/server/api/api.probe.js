import isPlainObject from 'lodash/isPlainObject';
import uuid from 'uuid';
import {
  ERR_BAD_REQUEST,
  ERR_NOT_FOUND,
} from '../constants';
import { validateProbeProfile } from '../lib/probe/profiles';
import config from '../services/configstore';

const CONFIG_KEY = 'probe.profiles';

/**
 * @brief Reads the probe profiles from the configuration.
 * @return the profiles; entries without an ID (e.g. from a hand-edited .cncrc) are left out
 */
const getProfiles = () => {
  const profiles = config.get(CONFIG_KEY, []);
  return (Array.isArray(profiles) ? profiles : []).filter(profile => isPlainObject(profile) && profile.id);
};

const sendNotFound = (res) => {
  res.status(ERR_NOT_FOUND).send({ msg: 'Not found' });
};

export const fetch = (req, res) => {
  res.send({ records: getProfiles() });
};

export const create = (req, res) => {
  const { profile, error } = validateProbeProfile(req.body);
  if (error) {
    res.status(ERR_BAD_REQUEST).send({ msg: error });
    return;
  }

  const record = { id: uuid.v4(), ...profile };
  config.set(CONFIG_KEY, [...getProfiles(), record]);

  res.send(record);
};

export const read = (req, res) => {
  const record = getProfiles().find(({ id }) => id === req.params.id);
  if (!record) {
    sendNotFound(res);
    return;
  }

  res.send(record);
};

export const update = (req, res) => {
  const profiles = getProfiles();
  const existing = profiles.find(({ id }) => id === req.params.id);
  if (!existing) {
    sendNotFound(res);
    return;
  }

  const { profile, error } = validateProbeProfile({ ...existing, ...req.body });
  if (error) {
    res.status(ERR_BAD_REQUEST).send({ msg: error });
    return;
  }

  const record = { id: existing.id, ...profile };
  config.set(CONFIG_KEY, profiles.map(item => ((item === existing) ? record : item)));

  res.send(record);
};

export const __delete = (req, res) => {
  const profiles = getProfiles();
  const remaining = profiles.filter(({ id }) => id !== req.params.id);
  if (remaining.length === profiles.length) {
    sendNotFound(res);
    return;
  }

  config.set(CONFIG_KEY, remaining);

  res.send({ id: req.params.id });
};
