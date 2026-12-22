import find from 'lodash/find';
import castArray from 'lodash/castArray';
import isPlainObject from 'lodash/isPlainObject';
import { v4 as uuidv4 } from '../lib/uuid';
import logger from '../lib/logger';
import taskRunner from '../services/taskrunner';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:commands');
const CONFIG_KEY = 'commands';

const createBody = v.object({
  enabled: v.optional(v.boolean()),
  title: v.string({ nonEmpty: true }),
  commands: v.string({ nonEmpty: true }),
});

const updateBody = v.object({
  enabled: v.optional(v.boolean()),
  title: v.optional(v.string()),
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
        const { id, mtime, enabled, title, commands } = { ...record };
        return { id, mtime, enabled, title, commands };
      })
    });
  } else {
    res.send({
      records: records.map(record => {
        const { id, mtime, enabled, title, commands } = { ...record };
        return { id, mtime, enabled, title, commands };
      })
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const { enabled = true, title, commands } = req.valid.body;

  try {
    const records = getSanitizedRecords();
    const record = {
      id: uuidv4(),
      mtime: new Date().getTime(),
      enabled: !!enabled,
      title: title,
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

  const { mtime, enabled, title, commands } = { ...record };
  res.send({ id, mtime, enabled, title, commands });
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
    title = record.title,
    commands = record.commands
  } = req.valid.body;

  try {
    record.mtime = new Date().getTime();
    record.enabled = Boolean(enabled);
    record.title = String(title || '');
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

export const run = route({ params: idParams }, (req, res) => {
  const id = req.valid.params.id;
  const records = getSanitizedRecords();
  const record = find(records, { id: id });

  if (!record) {
    sendNotFound(res);
    return;
  }

  const title = record.title;
  const commands = record.commands;

  log.info(`run: title="${title}", commands="${commands}"`);

  const taskId = taskRunner.run(commands, title);

  res.send({ taskId: taskId });
});
