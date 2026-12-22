import find from 'lodash/find';
import castArray from 'lodash/castArray';
import isPlainObject from 'lodash/isPlainObject';
import { v4 as uuidv4 } from '../lib/uuid';
import logger from '../lib/logger';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:events');
const CONFIG_KEY = 'events';

const createBody = v.object({
  enabled: v.optional(v.boolean()),
  event: v.string({ nonEmpty: true }),
  trigger: v.string({ nonEmpty: true }),
  commands: v.string({ nonEmpty: true }),
});

const updateBody = v.object({
  enabled: v.optional(v.boolean()),
  event: v.optional(v.string()),
  trigger: v.optional(v.string()),
  commands: v.optional(v.string()),
});

const getSanitizedRecords = () => {
  const records = castArray(config.get(CONFIG_KEY, []));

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

    // Alias command
    if (!record.commands) {
      record.commands = record.command || '';
      delete record.command;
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
        const { id, mtime, enabled, event, trigger, commands } = { ...record };
        return { id, mtime, enabled, event, trigger, commands };
      })
    });
  } else {
    res.send({
      records: records.map(record => {
        const { id, mtime, enabled, event, trigger, commands } = { ...record };
        return { id, mtime, enabled, event, trigger, commands };
      })
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const { enabled = true, event, trigger, commands } = req.valid.body;

  try {
    const records = getSanitizedRecords();
    const record = {
      id: uuidv4(),
      mtime: new Date().getTime(),
      enabled: !!enabled,
      event: event,
      trigger: trigger,
      commands: commands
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

  const { mtime, enabled, event, trigger, commands } = { ...record };
  res.send({ id, mtime, enabled, event, trigger, commands });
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
    event = record.event,
    trigger = record.trigger,
    commands = record.commands
  } = req.valid.body;

  try {
    record.mtime = new Date().getTime();
    record.enabled = Boolean(enabled);
    record.event = String(event || '');
    record.trigger = String(trigger || '');
    record.commands = String(commands || '');

    // Remove deprecated parameter
    if (record.command !== undefined) {
      delete record.command;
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
