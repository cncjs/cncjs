/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import config from '..';

const originalFile = config.file;
const originalConfig = config.config;
let directory;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-atomic-'));
  config.file = path.join(directory, 'cncrc.json');
  config.config = {};
  config.lastWritten = null;
});

afterEach(() => {
  config.file = originalFile;
  config.config = originalConfig;
  jest.restoreAllMocks();
  fs.rmSync(directory, { recursive: true });
});

describe('atomic writes', () => {
  test('writes through a temp file in the same directory and renames it', () => {
    const renameSpy = jest.spyOn(fs, 'renameSync');
    config.set('foo', 'bar');

    expect(JSON.parse(fs.readFileSync(config.file, 'utf8')).foo).toBe('bar');
    expect(renameSpy).toHaveBeenCalledTimes(1);
    const [from, to] = renameSpy.mock.calls[0];
    expect(path.dirname(from)).toBe(path.dirname(to));
    expect(from).not.toBe(to);
    expect(fs.readdirSync(directory)).toEqual(['cncrc.json']);
  });

  test('a failed write leaves the original intact and no temp file behind', () => {
    config.set('foo', 'bar');
    const before = fs.readFileSync(config.file, 'utf8');

    jest.spyOn(fs, 'renameSync').mockImplementation(() => {
 throw new Error('boom');
});
    const onError = jest.fn();
    config.once('error', onError);
    expect(config.sync()).toBe(false);

    expect(onError).toHaveBeenCalled();
    expect(fs.readFileSync(config.file, 'utf8')).toBe(before);
    expect(fs.readdirSync(directory)).toEqual(['cncrc.json']);
  });

  test('keeps the file mode and writes through a symlinked config', () => {
    const real = path.join(directory, 'real.json');
    fs.writeFileSync(real, '{}', { mode: 0o600 });
    fs.symlinkSync(real, config.file);

    config.set('foo', 'bar');

    expect(fs.lstatSync(config.file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(real, 'utf8')).foo).toBe('bar');
    expect(fs.statSync(real).mode % 0o1000).toBe(0o600);
  });
});

describe('watcher', () => {
  test('does not reload for its own writes but still emits change', () => {
    config.set('foo', 'bar');
    const reload = jest.spyOn(config, 'reload');
    const onChange = jest.fn();
    config.on('change', onChange);

    config.handleFileChange();

    expect(reload).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    config.removeListener('change', onChange);
  });

  test('reloads when the file was edited externally', () => {
    config.set('foo', 'bar');
    fs.writeFileSync(config.file, JSON.stringify({ foo: 'external' }));
    const onChange = jest.fn();
    config.on('change', onChange);

    config.handleFileChange();

    expect(config.get('foo')).toBe('external');
    expect(onChange).toHaveBeenCalledTimes(1);
    config.removeListener('change', onChange);
  });

  test('coalesces a burst of events into one handler run', () => {
    jest.useFakeTimers();
    try {
      const handler = jest.spyOn(config, 'handleFileChange').mockImplementation(() => {});
      config.scheduleFileChange();
      config.scheduleFileChange();
      config.scheduleFileChange();
      jest.advanceTimersByTime(config.watchDebounceMs + 1);
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
