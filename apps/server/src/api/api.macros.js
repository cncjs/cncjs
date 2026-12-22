import find from 'lodash/find';
import castArray from 'lodash/castArray';
import isPlainObject from 'lodash/isPlainObject';
import { v4 as uuidv4 } from '../lib/uuid';
import logger from '../lib/logger';
import config from '../services/configstore';
import { getPagingRange } from './paging';
import { sendNotFound, sendSaveFailed } from './errors';
import { idParams, pagingQuery, route, v } from './validation';

const log = logger('api:macros');
const CONFIG_KEY = 'macros';

const createBody = v.object({
  name: v.string({ nonEmpty: true }),
  content: v.string({ nonEmpty: true }),
});

const updateBody = v.object({
  name: v.optional(v.string()),
  content: v.optional(v.string()),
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
        const { id, mtime, name, content } = { ...record };
        return { id, mtime, name, content };
      })
    });
  } else {
    res.send({
      records: records.map(record => {
        const { id, mtime, name, content } = { ...record };
        return { id, mtime, name, content };
      })
    });
  }
});

export const create = route({ body: createBody }, (req, res) => {
  const { name, content } = req.valid.body;

  try {
    const records = getSanitizedRecords();
    const record = {
      id: uuidv4(),
      mtime: new Date().getTime(),
      name: name,
      content: content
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

  const { mtime, name, content } = { ...record };
  res.send({ id, mtime, name, content });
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
    content = record.content
  } = req.valid.body;

  try {
    record.mtime = new Date().getTime();
    record.name = String(name || '');
    record.content = String(content || '');

    config.set(CONFIG_KEY, records);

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
