import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { ensureArray } from 'ensure-type';
import isPlainObject from 'lodash/isPlainObject';
import find from 'lodash/find';
import some from 'lodash/some';
import { v4 as uuidv4 } from '../lib/uuid';
import settings from '../config/settings';
import logger from '../lib/logger';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendError, sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:users');
const CONFIG_KEY = 'users';

const signinBody = v.object({
  token: v.optional(v.string()),
  name: v.optional(v.string()),
  password: v.optional(v.string()),
});

const createBody = v.object({
  enabled: v.optional(v.boolean()),
  name: v.string({ nonEmpty: true }),
  password: v.string({ nonEmpty: true }),
});

const updateBody = v.object({
  enabled: v.optional(v.boolean()),
  name: v.optional(v.string({ nonEmpty: true })),
  oldPassword: v.optional(v.string()),
  newPassword: v.optional(v.string()),
});

// Generate access token
// https://github.com/auth0/node-jsonwebtoken#jwtsignpayload-secretorprivatekey-options-callback
// Note. Do not use password and other sensitive fields in the payload
const generateAccessToken = (payload, secret = settings.secret) => {
  const token = jwt.sign(payload, secret, {
    expiresIn: settings.accessTokenLifetime
  });

  return token;
};

const getSanitizedRecords = () => {
  const records = ensureArray(config.get(CONFIG_KEY, []));

  let shouldUpdate = false;
  for (let i = 0; i < records.length; ++i) {
    if (!isPlainObject(records[i])) {
      records[i] = {};
    }

    const record = records[i];

    if (!record.id) {
      record.id = uuidv4();
      shouldUpdate = true;
    }

    // Defaults to true
    if (record.enabled === undefined) {
      record.enabled = true;
    }
  }

  if (shouldUpdate) {
    log.debug(`update sanitized records: ${JSON.stringify(records)}`);

    // Pass `{ silent changes }` will suppress the change event
    config.set(CONFIG_KEY, records, { silent: true });
  }

  return records;
};

export const signin = route({ body: signinBody }, (req, res) => {
  const { token = '', name = '', password = '' } = req.valid.body;
  const users = getSanitizedRecords();
  const enabledUsers = users.filter(user => {
    return user.enabled;
  });

  if (enabledUsers.length === 0) {
    const user = { id: '', name: '' };
    const payload = { ...user };
    const token = generateAccessToken(payload, settings.secret); // generate access token
    res.send({
      enabled: false, // session is disabled
      token: token,
      name: user.name // empty name
    });
    return;
  }

  if (!token) {
    const user = find(enabledUsers, { name: name });
    const valid = user && bcrypt.compareSync(password, user.password);

    if (!valid) {
      sendError(res, 401, 'EAUTH', 'Authentication failed');
      return;
    }

    const payload = {
      id: user.id,
      name: user.name
    };
    const token = generateAccessToken(payload, settings.secret); // generate access token
    res.send({
      enabled: true, // session is enabled
      token: token, // new token
      name: user.name
    });
    return;
  }

  jwt.verify(token, settings.secret, (err, user) => {
    if (err) {
      // An invalid or expired token is the client's problem, not a server failure
      sendError(res, 401, 'EAUTH', 'Authentication failed');
      return;
    }

    const iat = new Date(user.iat * 1000).toISOString();
    const exp = new Date(user.exp * 1000).toISOString();
    log.debug(`jwt.verify: user.id=${user.id}, user.name=${user.name}, user.iat=${iat}, user.exp=${exp}`);

    user = find(enabledUsers, { id: user.id, name: user.name });
    if (!user) {
      sendError(res, 401, 'EAUTH', 'Authentication failed');
      return;
    }

    res.send({
      enabled: true, // session is enabled
      token: token, // old token
      name: user.name
    });
  });
});

export const fetch = route({ query: pagingQuery }, (req, res) => {
  const records = getSanitizedRecords();
  const paging = !!req.valid.query.paging;

  if (paging) {
    const { page = 1, pageLength = 10 } = req.valid.query;
    const totalRecords = records.length;
    const [begin, end] = getPagingRange({ page, pageLength, totalRecords });
    const pagedRecords = records.slice(begin, end);

    res.send({
      pagination: {
        page: Number(page),
        pageLength: Number(pageLength),
        totalRecords: Number(totalRecords)
      },
      records: pagedRecords.map(record => {
        const { id, mtime, enabled, name } = { ...record };
        return { id, mtime, enabled, name };
      })
    });
  } else {
    res.send({
      records: records.map(record => {
        const { id, mtime, enabled, name } = { ...record };
        return { id, mtime, enabled, name };
      })
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const { enabled = true, name, password } = req.valid.body;

  const records = getSanitizedRecords();
  if (find(records, { name: name })) {
    sendError(res, 409, 'EEXIST', 'The specified user already exists');
    return;
  }

  try {
    const salt = bcrypt.genSaltSync();
    const hash = bcrypt.hashSync(password.trim(), salt);
    const records = getSanitizedRecords();
    const record = {
      id: uuidv4(),
      mtime: new Date().getTime(),
      enabled: enabled,
      name: name,
      password: hash
    };

    records.push(record);
    config.set(CONFIG_KEY, records);

    res.send({ id: record.id, mtime: record.mtime });
  } catch (err) {
    sendSaveFailed(res);
  }
});

export const read = route({ params: idParams }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  const { mtime, enabled, name } = { ...record };
  res.send({ id, mtime, enabled, name });
});

export const update = route({ params: idParams, body: updateBody }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  const {
    enabled = record.enabled,
    name = record.name,
    oldPassword = '',
    newPassword = ''
  } = req.valid.body;
  const willChangePassword = oldPassword && newPassword;

  if (willChangePassword && !bcrypt.compareSync(oldPassword, record.password)) {
    sendError(res, 412, 'EPRECOND', 'Incorrect password');
    return;
  }

  const inuse = (record) => {
    return record.id !== id && record.name === name;
  };
  if (some(records, inuse)) {
    sendError(res, 409, 'EEXIST', 'The specified user already exists');
    return;
  }

  try {
    record.mtime = new Date().getTime();
    record.enabled = Boolean(enabled);
    record.name = String(name || '');

    if (willChangePassword) {
      const salt = bcrypt.genSaltSync();
      const hash = bcrypt.hashSync(newPassword.trim(), salt);
      record.password = hash;
    }

    config.set(CONFIG_KEY, records);

    res.send({ id: record.id, mtime: record.mtime });
  } catch (err) {
    sendSaveFailed(res);
  }
});

export const __delete = route({ params: idParams }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  try {
    const filteredRecords = records.filter(record => {
      return record.id !== id;
    });
    config.set(CONFIG_KEY, filteredRecords);

    res.send({ id: record.id });
  } catch (err) {
    sendSaveFailed(res);
  }
});
