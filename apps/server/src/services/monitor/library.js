import fs from 'fs';
import path from 'path';

// Server file library: the watch directory doubles as the place uploaded
// G-code is stored. Names are validated strictly (a name is a single path
// component, never a path) and files are written atomically.

export const ALLOWED_EXTENSIONS = [
  '.nc', '.gcode', '.ngc', '.cnc', '.tap', '.txt', '.gc', '.ncc', '.tp', '.eia'
];

const MAX_NAME_LENGTH = 200;

const failure = (code, message) => {
  const err = new Error(message);
  err.code = code;
  return err;
};

// `CNCJS_FILES_DIR` names a folder that is created when no watch directory is configured (tests, e2e stack).
export const getDefaultDirectory = (env = process.env) => env.CNCJS_FILES_DIR || '';

// Explicit configuration (CLI, then .cncrc) wins. Without any, there is no watch directory.
export const resolveWatchDirectory = ({ cli, configured, env } = {}) => {
  const explicit = cli || configured;
  if (explicit) {
    return { directory: explicit, isDefault: false };
  }
  const directory = getDefaultDirectory(env);
  return { directory, isDefault: Boolean(directory) };
};

// Returns the name unchanged when it is acceptable, otherwise throws an error
// tagged EINVALIDNAME (bad name) or EBADEXTENSION.
export const sanitizeFileName = (name) => {
  if (typeof name !== 'string' || name === '') {
    throw failure('EINVALIDNAME', 'Invalid file name');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f/\\:*?"<>|]/.test(name) || name.startsWith('.') ||
    name.length > MAX_NAME_LENGTH || name !== name.trim() || name.endsWith('.')) {
    throw failure('EINVALIDNAME', 'Invalid file name');
  }
  if (!ALLOWED_EXTENSIONS.includes(path.extname(name).toLowerCase())) {
    throw failure('EBADEXTENSION', `Unsupported file type (allowed: ${ALLOWED_EXTENSIONS.join(', ')})`);
  }
  return name;
};

const numbered = (name, n) => {
  const ext = path.extname(name);
  return `${path.basename(name, ext)} (${n})${ext}`;
};

const exists = (target) => new Promise((resolve, reject) => {
  fs.lstat(target, (err) => {
    if (!err) {
      resolve(true);
    } else if (err.code === 'ENOENT') {
      resolve(false);
    } else {
      reject(err);
    }
  });
});

const nextFreeName = async (dir, name) => {
  for (let n = 1; ; ++n) {
    const candidate = numbered(name, n);
    // eslint-disable-next-line no-await-in-loop
    if (!(await exists(path.join(dir, candidate)))) {
      return candidate;
    }
  }
};

// Hard-link the temp file to its final name: unlike rename() this fails
// atomically with EEXIST when someone else took the name in between. Falls
// back to an exclusive copy on filesystems without hard links (FAT, exFAT).
const claim = (from, to) => new Promise((resolve, reject) => {
  fs.link(from, to, (err) => {
    if (!err) {
      resolve();
      return;
    }
    if (err.code === 'EEXIST') {
      reject(failure('EEXIST', 'File already exists'));
      return;
    }
    if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].indexOf(err.code) < 0) {
      reject(err);
      return;
    }
    fs.copyFile(from, to, fs.constants.COPYFILE_EXCL, (copyErr) => {
      if (copyErr) {
        reject(copyErr.code === 'EEXIST' ? failure('EEXIST', 'File already exists') : copyErr);
      } else {
        resolve();
      }
    });
  });
});

const unlinkQuiet = (file) => new Promise((resolve) => {
  fs.unlink(file, () => resolve());
});
const writeAll = (file, content) => new Promise((resolve, reject) => {
  fs.writeFile(file, content, { flag: 'wx' }, (err) => (err ? reject(err) : resolve()));
});
const rename = (from, to) => new Promise((resolve, reject) => {
  fs.rename(from, to, (err) => (err ? reject(err) : resolve()));
});
const resolveRoot = (root) => new Promise((resolve, reject) => {
  fs.realpath(root, (err, realRoot) => (err ? reject(err) : resolve(realRoot)));
});

// Save `content` (string or Buffer) as `name` directly inside `root`.
// Resolves { name }. Rejects with EEXIST (+ `suggestedName`) when the name is
// taken and neither `overwrite` nor `rename` is set.
export const saveFile = async (root, name, content, { overwrite = false, rename: keepBoth = false, maxFileSize = Infinity } = {}) => {
  const safeName = sanitizeFileName(name);
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw failure('EINVALIDNAME', 'No file content');
  }
  if (Buffer.byteLength(content) > maxFileSize) {
    throw failure('ETOOLARGE', 'Payload too large');
  }

  const dir = await resolveRoot(root);
  const target = path.join(dir, safeName);
  if (path.dirname(target) !== dir) {
    throw failure('EINVALIDNAME', 'Invalid file name');
  }

  if (!overwrite && !keepBoth && await exists(target)) {
    const err = failure('EEXIST', 'File already exists');
    err.suggestedName = await nextFreeName(dir, safeName);
    throw err;
  }

  const temp = path.join(dir, `.upload-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
  try {
    await writeAll(temp, content);

    if (overwrite) {
      await rename(temp, target);
      return { name: safeName };
    }

    let finalName = safeName;
    for (let n = 1; ; ++n) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await claim(temp, path.join(dir, finalName));
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') {
          throw err;
        }
        if (!keepBoth) {
          // eslint-disable-next-line no-await-in-loop
          err.suggestedName = await nextFreeName(dir, safeName);
          throw err;
        }
        finalName = numbered(safeName, n);
      }
    }
    await unlinkQuiet(temp);
    return { name: finalName };
  } catch (err) {
    await unlinkQuiet(temp);
    throw err;
  }
};

// Root-level regular files (no dotfiles, no directories), newest first.
export const listFiles = (root) => new Promise((resolve, reject) => {
  fs.readdir(root, { withFileTypes: true }, (err, entries) => {
    if (err) {
      reject(err);
      return;
    }
    const names = entries.filter((e) => !e.name.startsWith('.') && (e.isFile() || e.isSymbolicLink())).map((e) => e.name);
    Promise.all(names.map((name) => new Promise((done) => {
      fs.stat(path.join(root, name), (statErr, stat) => {
        done(!statErr && stat.isFile()
          ? { name, type: 'f', size: stat.size, mtime: stat.mtime, atime: stat.atime, ctime: stat.ctime }
          : null);
      });
    }))).then((files) => {
      resolve(files.filter(Boolean).sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name)));
    });
  });
});
