import fs from 'fs';
import path from 'path';
import type { KeypadDevice } from '@cncjs-next/shared/keypad';

export const BY_ID_DIR = '/dev/input/by-id';
export const INPUT_DIR = '/dev/input';
export const PROC_DEVICES = '/proc/bus/input/devices';

/** The few file system calls the device lookup needs (a seam for tests). */
export interface DeviceFs {
  readdir(dir: string): Promise<string[]>;
  realpath(file: string): Promise<string>;
  readFile(file: string): Promise<string>;
}

export const nodeDeviceFs: DeviceFs = {
  readdir: (dir) => fs.promises.readdir(dir),
  realpath: (file) => fs.promises.realpath(file),
  readFile: (file) => fs.promises.readFile(file, 'utf8'),
};

interface ProcDevice {
  name: string;
  kbd: boolean;
}

/**
 * Parses `/proc/bus/input/devices` into `eventN -> {name, kbd}`. A block looks like
 *
 *     N: Name="MOSART Semi. 2.4G Keyboard Mouse"
 *     H: Handlers=sysrq kbd event2 leds
 */
export const parseProcDevices = (text: string): Map<string, ProcDevice> => {
  const devices = new Map<string, ProcDevice>();
  text.split(/\r?\n\r?\n/).forEach((block) => {
    const name = /^N: Name="(.*)"$/m.exec(block);
    const handlers = /^H: Handlers=(.*)$/m.exec(block);
    if (!name || !handlers) {
      return;
    }
    const words = handlers[1].trim().split(/\s+/);
    const kbd = words.includes('kbd');
    words.filter((word) => /^event\d+$/.test(word)).forEach((event) => {
      devices.set(event, { name: name[1], kbd });
    });
  });
  return devices;
};

const readProcDevices = async (deviceFs: DeviceFs): Promise<Map<string, ProcDevice>> => {
  try {
    return parseProcDevices(await deviceFs.readFile(PROC_DEVICES));
  } catch {
    return new Map();
  }
};

const readdirOrEmpty = async (deviceFs: DeviceFs, dir: string): Promise<string[]> => {
  try {
    return await deviceFs.readdir(dir);
  } catch {
    return [];
  }
};

/**
 * Candidate devices: every `/dev/input/by-id/*event*` link (stable across reboots and USB ports) with
 * the name from `/proc/bus/input/devices`. Without a by-id directory (some containers) the plain
 * `/dev/input/event*` nodes are listed instead. `kind` is `kbd` for the keyboard interface.
 */
export const listKeypadDevices = async (deviceFs: DeviceFs = nodeDeviceFs): Promise<KeypadDevice[]> => {
  const proc = await readProcDevices(deviceFs);
  const nameOf = async (file: string): Promise<{ name: string | null; kbd: boolean }> => {
    try {
      const entry = proc.get(path.basename(await deviceFs.realpath(file)));
      return { name: entry ? entry.name : null, kbd: entry ? entry.kbd : false };
    } catch {
      return { name: null, kbd: false };
    }
  };

  const byId = (await readdirOrEmpty(deviceFs, BY_ID_DIR)).filter((entry) => entry.includes('event')).sort();
  if (byId.length > 0) {
    return Promise.all(byId.map(async (entry): Promise<KeypadDevice> => {
      const file = path.posix.join(BY_ID_DIR, entry);
      const { name } = await nameOf(file);
      return { path: file, name, kind: /-event-kbd$/.test(entry) ? 'kbd' : 'other' };
    }));
  }

  const plain = (await readdirOrEmpty(deviceFs, INPUT_DIR)).filter((entry) => /^event\d+$/.test(entry))
    .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  return plain.map((entry): KeypadDevice => {
    const known = proc.get(entry);
    return { path: path.posix.join(INPUT_DIR, entry), name: known ? known.name : null, kind: known && known.kbd ? 'kbd' : 'other' };
  });
};

/** The device used when `keypad.device` is empty: the first `*-event-kbd` link. */
export const pickDefaultDevice = (devices: readonly KeypadDevice[]): KeypadDevice | null => (
  devices.find((device) => device.path.startsWith(`${BY_ID_DIR}/`) && device.kind === 'kbd') || null
);

/** Name of one device (for the status), looked up by its path. */
export const deviceNameFor = async (file: string, deviceFs: DeviceFs = nodeDeviceFs): Promise<string | null> => {
  const devices = await listKeypadDevices(deviceFs);
  const match = devices.find((device) => device.path === file);
  if (match && match.name) {
    return match.name;
  }
  try {
    const proc = await readProcDevices(deviceFs);
    const entry = proc.get(path.basename(await deviceFs.realpath(file)));
    return entry ? entry.name : null;
  } catch {
    return null;
  }
};
