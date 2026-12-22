import fs from 'fs';
import os from 'os';
import path from 'path';
import monitor from '../../../services/monitor';

/**
 * Points the watch-directory service at a fresh temporary directory (without starting the file
 * watcher). Call `remove()` to restore the service and delete the directory (a directory that the
 * caller passed in is left alone).
 */
export const useFakeWatchDir = (existingDir) => {
  const dir = existingDir || fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-watch-test-'));
  const spies = [
    jest.spyOn(monitor, 'isConfigured').mockReturnValue(true),
    jest.spyOn(monitor, 'readFile').mockImplementation((file, callback) => {
      fs.readFile(path.join(dir, file), 'utf8', callback);
    }),
    jest.spyOn(monitor, 'writeFile').mockImplementation((file, data, callback) => {
      fs.writeFile(path.join(dir, path.basename(file)), data, 'utf8', callback);
    }),
  ];

  return {
    dir,
    file: (name) => path.join(dir, name),
    remove: () => {
      spies.forEach((spy) => spy.mockRestore());
      if (!existingDir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
};
