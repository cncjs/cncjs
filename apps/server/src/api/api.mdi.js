import { ensureArray } from 'ensure-type';
import find from 'lodash/find';
import isPlainObject from 'lodash/isPlainObject';
import { v4 as uuidv4 } from '../lib/uuid';
import logger from '../lib/logger';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:mdi');
const CONFIG_KEY = 'mdi';

const createBody = v.object({
  name: v.string({ nonEmpty: true }),
  command: v.string({ nonEmpty: true }),
  grid: v.optional(v.record()),
});

const updateBody = v.object({
  name: v.optional(v.string()),
  command: v.optional(v.string()),
  grid: v.optional(v.record()),
});

const bulkBody = v.object({
  records: v.array(v.record()),
});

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
  }

  if (shouldUpdate) {
    log.debug(`update sanitized records: ${JSON.stringify(records)}`);

    // Pass `{ silent changes }` will suppress the change event
    config.set(CONFIG_KEY, records, { silent: true });
  }

  return records;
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
      records: pagedRecords.map(record => {
        const { id, name, command, grid = {} } = { ...record };
        return { id, name, command, grid };
      })
    });
  } else {
    res.send({
      records: records.map(record => {
        const { id, name, command, grid = {} } = { ...record };
        return { id, name, command, grid };
      })
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const { name, command, grid = {} } = req.valid.body;

  try {
    const records = getSanitizedRecords();
    const record = {
      id: uuidv4(),
      name: name,
      command: command,
      grid: grid
    };

    records.push(record);
    config.set(CONFIG_KEY, records);

    res.send({ err: null });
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

  const { name, command, grid = {} } = { ...record };
  res.send({ id, name, command, grid });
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
    name = record.name,
    command = record.command,
    grid = record.grid
  } = req.valid.body;

  try {
    record.name = String(name || '');
    record.command = String(command || '');
    record.grid = isPlainObject(grid) ? grid : {};

    config.set(CONFIG_KEY, records);

    res.send({ err: null });
  } catch (err) {
    sendSaveFailed(res);
  }
});

export const bulkUpdate = route({ body: bulkBody }, (req, res) => {
  const { records } = req.valid.body;

  const filteredRecords = records;

  for (let i = 0; i < filteredRecords.length; ++i) {
    const record = filteredRecords[i];
    const { id, name, command, grid = {} } = { ...record };

    if (!id) {
      record.id = uuidv4();
    }
    record.name = String(name || '');
    record.command = String(command || '');
    record.grid = isPlainObject(grid) ? grid : {};
  }

  try {
    config.set(CONFIG_KEY, filteredRecords);
    res.send({ err: null });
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

    res.send({ err: null });
  } catch (err) {
    sendSaveFailed(res);
  }
});
