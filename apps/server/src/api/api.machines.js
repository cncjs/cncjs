import { ensureNumber, ensureString } from 'ensure-type';
import _get from 'lodash/get';
import _set from 'lodash/set';
import _find from 'lodash/find';
import _castArray from 'lodash/castArray';
import _isPlainObject from 'lodash/isPlainObject';
import { v4 as uuidv4 } from '../lib/uuid';
import logger from '../lib/logger';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:machines');
const CONFIG_KEY = 'machines';

const limit = v.optional(v.number({ coerce: true }));
const limits = v.object({
  xmin: limit,
  xmax: limit,
  ymin: limit,
  ymax: limit,
  zmin: limit,
  zmax: limit,
});

const createBody = v.object({
  id: v.optional(v.string()),
  name: v.string({ nonEmpty: true }),
  limits: v.optional(limits),
});

const updateBody = v.object({
  name: v.optional(v.string()),
  limits: v.optional(limits),
});

const getSanitizedRecords = () => {
  const records = _castArray(config.get(CONFIG_KEY, []));

  let shouldUpdate = false;
  for (let i = 0; i < records.length; ++i) {
    if (!_isPlainObject(records[i])) {
      records[i] = {};
    }

    const record = records[i];

    if (!record.id) {
      record.id = uuidv4();
      shouldUpdate = true;
    }
  }

  if (shouldUpdate) {
    log.debug(`update sanitized records: ${JSON.stringify(records)}`);

    // Pass `{ silent changes }` will suppress the change event
    config.set(CONFIG_KEY, records, { silent: true });
  }

  return records;
};

const ensureMachineProfile = (payload) => {
  const { id, name, limits } = { ...payload };
  const { xmin = 0, xmax = 0, ymin = 0, ymax = 0, zmin = 0, zmax = 0 } = { ...limits };

  return {
    id,
    name: ensureString(name),
    limits: {
      xmin: ensureNumber(xmin) || 0,
      xmax: ensureNumber(xmax) || 0,
      ymin: ensureNumber(ymin) || 0,
      ymax: ensureNumber(ymax) || 0,
      zmin: ensureNumber(zmin) || 0,
      zmax: ensureNumber(zmax) || 0,
    }
  };
};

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
      records: pagedRecords.map(record => ensureMachineProfile(record))
    });
  } else {
    res.send({
      records: records.map(record => ensureMachineProfile(record))
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const record = req.valid.body;

  try {
    const records = getSanitizedRecords();
    records.push(ensureMachineProfile(record));
    config.set(CONFIG_KEY, records);

    res.send({ id: record.id });
  } catch (err) {
    sendSaveFailed(res);
  }
});

export const read = route({ params: idParams }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = _find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  res.send(ensureMachineProfile(record));
});

export const update = route({ params: idParams, body: updateBody }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = _find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  try {
    const nextRecord = req.valid.body;

    [ // [key, ensureType]
      ['name', ensureString],
      ['limits.xmin', ensureNumber],
      ['limits.xmax', ensureNumber],
      ['limits.ymin', ensureNumber],
      ['limits.ymax', ensureNumber],
      ['limits.zmin', ensureNumber],
      ['limits.zmax', ensureNumber],
    ].forEach(it => {
      const [key, ensureType] = it;
      const defaultValue = _get(record, key);
      const value = _get(nextRecord, key, defaultValue);

      _set(record, key, (typeof ensureType === 'function') ? ensureType(value) : value);
    });

    config.set(CONFIG_KEY, records);

    res.send({ id: record.id });
  } catch (err) {
    sendSaveFailed(res);
  }
});

export const __delete = route({ params: idParams }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = _find(records, { id: id });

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
