/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getDefaultDirectory,
  resolveWatchDirectory,
  sanitizeFileName,
  saveFile,
  listFiles
} from '../library';

describe('default folder resolution', () => {
  test('no watch directory without configuration', () => {
    expect(resolveWatchDirectory({ env: {} })).toEqual({ directory: '', isDefault: false });
  });

  test('CNCJS_FILES_DIR names a folder (tests and the e2e stack use it)', () => {
    expect(getDefaultDirectory({ CNCJS_FILES_DIR: '/tmp/files' })).toBe('/tmp/files');
  });

  test('CLI option wins over .cncrc, and both win over CNCJS_FILES_DIR', () => {
    const env = { CNCJS_FILES_DIR: '/tmp/files' };
    expect(resolveWatchDirectory({ cli: '/a', configured: '/b', env })).toEqual({ directory: '/a', isDefault: false });
    expect(resolveWatchDirectory({ configured: '/b', env })).toEqual({ directory: '/b', isDefault: false });
  });
});

describe('sanitizeFileName', () => {
  test('accepts G-code names, case-insensitively', () => {
    ['a.nc', 'My Part (1).GCODE', 'x.tap', 'a.b.ngc'].forEach((n) => expect(sanitizeFileName(n)).toBe(n));
  });

  test.each(['', '.', '..', '../a.nc', 'a/b.nc', 'a\\b.nc', '/a.nc', '.a.nc', 'a\0.nc', 'a\n.nc', ' a.nc', 'a.nc ', 'a:b.nc', 'x'.repeat(300) + '.nc'])(
    'rejects %j', (n) => expect(() => sanitizeFileName(n)).toThrow(expect.objectContaining({ code: 'EINVALIDNAME' }))
  );

  test('rejects other extensions and no extension', () => {
    ['a.exe', 'a', 'a.nc.sh'].forEach((n) => expect(() => sanitizeFileName(n)).toThrow(expect.objectContaining({ code: 'EBADEXTENSION' })));
  });
});

describe('saveFile / listFiles', () => {
  let root;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-lib-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('writes atomically and leaves no temp files', async () => {
    await expect(saveFile(root, 'a.nc', 'G0 X1')).resolves.toEqual({ name: 'a.nc' });
    expect(fs.readdirSync(root)).toEqual(['a.nc']);
  });

  test('a missing root fails', async () => {
    await expect(saveFile(path.join(root, 'nope'), 'a.nc', 'x')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('exists -> EEXIST with suggestion; temp file removed', async () => {
    await saveFile(root, 'a.nc', 'one');
    await expect(saveFile(root, 'a.nc', 'two')).rejects.toMatchObject({ code: 'EEXIST', suggestedName: 'a (1).nc' });
    expect(fs.readdirSync(root)).toEqual(['a.nc']);
  });

  test('a root that is a symlink to a real folder still works', async () => {
    const link = path.join(os.tmpdir(), `cncjs-lib-link-${process.pid}`);
    fs.symlinkSync(root, link);
    try {
      await saveFile(link, 'a.nc', 'x');
      expect(fs.existsSync(path.join(root, 'a.nc'))).toBe(true);
    } finally {
      fs.unlinkSync(link);
    }
  });

  test('listFiles returns root-level files only, newest first, without dotfiles', async () => {
    await saveFile(root, 'old.nc', 'o');
    await saveFile(root, 'new.nc', 'nn');
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, '.hidden'), 'x');
    const t = new Date(Date.now() - 10000);
    fs.utimesSync(path.join(root, 'old.nc'), t, t);
    const files = await listFiles(root);
    expect(files.map((f) => f.name)).toEqual(['new.nc', 'old.nc']);
    expect(files[0]).toMatchObject({ type: 'f', size: 2 });
  });
});
