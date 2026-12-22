import { type KeyValueStorage, getBrowserStorage } from '../../../lib/storage';
import {
  DEFAULT_SIM_SPEED, readSimSpeed as readSpeed, writeSimSpeed as writeSpeed, type SimSpeed
} from 'app/lib/gcode-sim/playback';

/** The tablet's own storage key; the desktop UI uses another one. */
export const SIM_SPEED_KEY = 'cncjs.tablet.runSimSpeed';

export { DEFAULT_SIM_SPEED };

/** The stored speed (per device); anything unknown, or a blocked storage, gives 1x. */
export const readSimSpeed = (storage: KeyValueStorage | null = getBrowserStorage()): SimSpeed => readSpeed(SIM_SPEED_KEY, storage);

export const writeSimSpeed = (speed: SimSpeed, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeSpeed(SIM_SPEED_KEY, speed, storage);
};
