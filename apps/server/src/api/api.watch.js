import settings from '../config/settings';
import monitor from '../services/monitor';
import { sendError } from './errors';
import { route, v } from './validation';

const ERR_INSUFFICIENT_STORAGE = 507;

const fileOptional = v.object({ file: v.optional(v.string()) });

// `file` arrives in the body or in the query string; the body wins.
const getFileName = (req) => req.valid.body.file || req.valid.query.file || '';

const sendNoFile = (res) => {
  sendError(res, 400, 'EINVAL', 'No file specified', [{ path: 'file', message: 'is required' }]);
};

export const getStatus = route({}, (req, res) => {
  res.send({ configured: monitor.isConfigured() });
});

// The library is flat: root-level files only, newest first.
export const getFiles = route({}, (req, res) => {
  monitor.listFiles()
    .then((files) => {
      res.send({ path: '', files });
    })
    .catch(() => {
      sendError(res, 500, 'EIO', 'Failed listing files');
    });
});

// POST /api/watch/files  { name, content, overwrite?, rename? }
export const uploadFile = route({
  accept: ['application/json'],
  body: v.object({
    name: v.string({ nonEmpty: true }),
    // G-code files are large: the size is bounded by body-parser (256 MB) and maxFileSize in saveFile, not by the
    // validator's default string length (1,000,000 chars), which rejected every file above ~1 MB
    content: v.string({ maxLength: Infinity }),
    overwrite: v.optional(v.boolean()),
    rename: v.optional(v.boolean()),
  })
}, (req, res) => {
  const { name, content, overwrite, rename } = req.valid.body;
  const { maxFileSize } = settings.middleware.upload;

  monitor.saveFile(name, content, { overwrite: overwrite === true, rename: rename === true, maxFileSize })
    .then((saved) => {
      res.send({ file: saved.name });
    })
    .catch((err) => {
      switch (err && err.code) {
      case 'EEXIST':
        // `exists` and `suggestedName` stay top-level: the client's duplicate dialog reads them there
        sendError(res, 409, 'EEXIST', 'File already exists', { suggestedName: err.suggestedName }, { exists: true, suggestedName: err.suggestedName });
        break;
      case 'EINVALIDNAME':
      case 'ENOTCONFIGURED':
        sendError(res, 400, err.code, err.message);
        break;
      case 'EBADEXTENSION':
        sendError(res, 415, 'EBADEXTENSION', err.message);
        break;
      case 'ETOOLARGE':
        sendError(res, 413, 'ETOOLARGE', err.message);
        break;
      case 'ENOSPC':
      case 'EDQUOT':
        sendError(res, ERR_INSUFFICIENT_STORAGE, 'ENOSPC', 'Not enough disk space');
        break;
      default:
        sendError(res, 500, 'EIO', 'Failed saving file');
      }
    });
});

export const readFile = route({ query: fileOptional, body: fileOptional }, (req, res) => {
  const file = getFileName(req);

  if (!file) {
    sendNoFile(res);
    return;
  }

  monitor.readFile(file, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendError(res, 404, 'ENOENT', 'File not found');
      } else if (err.code === 'EINVALIDNAME' || err.code === 'ENOTCONFIGURED') {
        sendError(res, 400, err.code, 'Invalid file name');
      } else {
        sendError(res, 500, 'EIO', 'Failed reading file');
      }
      return;
    }

    res.send({ file: file, data: data });
  });
});

// The upload kind is taken from the content type rather than inferred from
// whether body-parser produced anything: an empty JSON body (`{}`) parses to
// an empty object, which is indistinguishable from "not parsed" and would
// otherwise be streamed to disk instead of answering "No file specified".
//
// A raw upload carries only the file's bytes, so its name comes from the
// query string and the body is not validated (it is the stream).
export const writeFile = route({
  accept: ['application/octet-stream', 'application/json'],
  query: fileOptional,
}, (req, res) => {
  const isRawUpload = Boolean(req.is('application/octet-stream'));

  let file = '';
  let data = '';
  if (isRawUpload) {
    file = req.valid.query.file || '';
  } else {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if ((body.file !== undefined && typeof body.file !== 'string') || (body.data !== undefined && typeof body.data !== 'string')) {
      sendError(res, 400, 'EINVAL', 'Invalid request', [{ path: 'body', message: '"file" and "data" must be strings' }]);
      return;
    }
    file = body.file || '';
    data = body.data || '';
  }

  if (!file) {
    sendNoFile(res);
    return;
  }

  const done = (err) => {
    if (err) {
      if (err.code === 'ETOOLARGE') {
        sendError(res, 413, 'ETOOLARGE', err.message || 'Payload too large');
      } else if (err.message === 'Watch directory is not configured') {
        sendError(res, 400, 'ENOTCONFIGURED', err.message);
      } else {
        sendError(res, 500, 'EIO', err.message || 'Failed writing file');
      }
      return;
    }

    res.send({ file });
  };

  if (isRawUpload) {
    const { maxFileSize } = settings.middleware.upload;
    monitor.writeStream(file, req, { maxFileSize }, done);
    return;
  }

  monitor.writeFile(file, data, done);
});

// The monitor tags its errors with a `code`; anything else is unexpected and
// becomes a 500.
const statusForError = (err) => {
  switch (err && err.code) {
  case 'ENOTCONFIGURED':
  case 'EINVALIDNAME':
  case 'ENOTFILE':
    return 400;
  case 'ENOENT':
    return 404;
  case 'EEXIST':
    return 409;
  case 'EPARTIAL':
  default:
    return 500;
  }
};

const sendMonitorError = (res, err, fallback) => {
  const status = statusForError(err);
  const code = (status === 500 && !(err && err.code === 'EPARTIAL')) ? 'EIO' : (err && err.code);
  sendError(res, status, code, (err && err.message) || fallback);
};

export const renameFile = route({
  query: v.object({ file: v.optional(v.string()), to: v.optional(v.string()) }),
  body: v.object({ file: v.optional(v.string()), to: v.optional(v.string()) }),
}, (req, res) => {
  const file = getFileName(req);
  const to = req.valid.body.to || req.valid.query.to || '';

  if (!file || !to) {
    const issues = [];
    if (!file) {
      issues.push({ path: 'file', message: 'is required' });
    }
    if (!to) {
      issues.push({ path: 'to', message: 'is required' });
    }
    sendError(res, 400, 'EINVAL', 'No file specified', issues);
    return;
  }

  monitor.renameFile(file, to, (err) => {
    if (err) {
      sendMonitorError(res, err, 'Failed renaming file');
      return;
    }

    res.send({ file: to });
  });
});

export const deleteFile = route({ query: fileOptional, body: fileOptional }, (req, res) => {
  const file = getFileName(req);

  if (!file) {
    sendNoFile(res);
    return;
  }

  monitor.deleteFile(file, (err) => {
    if (err) {
      sendMonitorError(res, err, 'Failed deleting file');
      return;
    }

    res.send({ file: file });
  });
});
