/* eslint-env jest */
import { readFileSync } from 'fs';
import { join } from 'path';
import { SIM_SPEED_KEY, readSimSpeed, writeSimSpeed } from '../lib/playback';
import { createMemoryStorage } from '../../../lib/storage';

describe('tablet simulation speed', () => {
  it('is stored under the tablet key', () => {
    const storage = createMemoryStorage();
    expect(SIM_SPEED_KEY).toBe('cncjs.tablet.runSimSpeed');
    expect(readSimSpeed(storage)).toBe(1);
    writeSimSpeed(25, storage);
    expect(storage.getItem(SIM_SPEED_KEY)).toBe('25');
    expect(readSimSpeed(storage)).toBe(25);
    storage.setItem(SIM_SPEED_KEY, '7');
    expect(readSimSpeed(storage)).toBe(1);
    expect(readSimSpeed(null)).toBe(1);
  });
});

describe('the tablet simulation never talks to the machine', () => {
  it.each(['SimPreview.tsx', 'lib/playback.ts'])('%s does not import the controller or the socket', (file) => {
    const text = readFileSync(join(__dirname, '..', file), 'utf8');
    expect(text).not.toMatch(/app\/lib\/controller|socket\.io|typedController|\.emit\(/);
  });
});
