/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import monitor from '../index';

const readFile = (file) => new Promise((resolve) => {
  monitor.readFile(file, (err, data) => resolve({ err, data }));
});

describe('monitor.readFile', () => {
  let base;
  let watchDirectory;

  beforeAll(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-read-')));
    watchDirectory = path.join(base, 'watch');
    fs.mkdirSync(path.join(watchDirectory, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(watchDirectory, 'a.nc'), 'G0 X1');
    fs.writeFileSync(path.join(watchDirectory, 'sub', 'b.nc'), 'G0 X2');

    monitor.start({ watchDirectory });
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + 2000;
      const poll = () => {
        if (monitor.isConfigured()) {
          resolve();
        } else if (Date.now() > deadline) {
          reject(new Error('monitor did not become configured'));
        } else {
          setTimeout(poll, 20);
        }
      };
      poll();
    });
  });

  afterAll(() => {
    monitor.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  test('reads a file in the root', async () => {
    expect(await readFile('a.nc')).toEqual({ err: null, data: 'G0 X1' });
  });

  test('reads a file in a subdirectory', async () => {
    expect((await readFile('sub/b.nc')).data).toBe('G0 X2');
  });

  test('reports a missing file as ENOENT', async () => {
    expect((await readFile('nope.nc')).err.code).toBe('ENOENT');
  });
});
