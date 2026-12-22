/* eslint-env jest */
import { listKeypadDevices, parseProcDevices, pickDefaultDevice, type DeviceFs } from '../devices';

const PROC = `I: Bus=0003 Vendor=248a Product=8367 Version=0110
N: Name="MOSART Semi. 2.4G Keyboard Mouse"
P: Phys=usb-3f980000.usb-1.3/input0
H: Handlers=sysrq kbd event2 leds
B: PROP=0

I: Bus=0003 Vendor=248a Product=8367 Version=0110
N: Name="MOSART Semi. 2.4G Keyboard Mouse"
H: Handlers=mouse0 event3
B: PROP=0

I: Bus=0003 Vendor=248a Product=8367 Version=0110
N: Name="MOSART Semi. 2.4G Keyboard Mouse Consumer Control"
H: Handlers=kbd event4
`;

const fakeFs = (files: Record<string, string[] | string>, links: Record<string, string> = {}): DeviceFs => ({
  readdir: async (dir) => {
    const entry = files[dir];
    if (!Array.isArray(entry)) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return entry;
  },
  realpath: async (file) => links[file] ?? file,
  readFile: async (file) => {
    const entry = files[file];
    if (typeof entry !== 'string') {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return entry;
  },
});

describe('parseProcDevices', () => {
  it('maps every event node to its name and keyboard flag', () => {
    const devices = parseProcDevices(PROC);
    expect(devices.get('event2')).toEqual({ name: 'MOSART Semi. 2.4G Keyboard Mouse', kbd: true });
    expect(devices.get('event3')).toEqual({ name: 'MOSART Semi. 2.4G Keyboard Mouse', kbd: false });
    expect(devices.get('event4')?.name).toBe('MOSART Semi. 2.4G Keyboard Mouse Consumer Control');
  });
});

describe('listKeypadDevices', () => {
  const byId = {
    '/dev/input/by-id': [
      'usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-kbd',
      'usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-mouse',
      'usb-MOSART_Semi._2.4G_Keyboard_Mouse-if01-event-kbd',
      'usb-MOSART_Semi._2.4G_Keyboard_Mouse-mouse',
    ],
    '/proc/bus/input/devices': PROC,
  };
  const links = {
    '/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-kbd': '/dev/input/event2',
    '/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-mouse': '/dev/input/event3',
    '/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-if01-event-kbd': '/dev/input/event4',
  };

  it('lists the by-id event links with names and kind, sorted', async () => {
    const devices = await listKeypadDevices(fakeFs(byId, links));
    expect(devices.map((d) => [d.path, d.name, d.kind])).toEqual([
      ['/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-kbd', 'MOSART Semi. 2.4G Keyboard Mouse', 'kbd'],
      ['/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-mouse', 'MOSART Semi. 2.4G Keyboard Mouse', 'other'],
      ['/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-if01-event-kbd', 'MOSART Semi. 2.4G Keyboard Mouse Consumer Control', 'kbd'],
    ]);
  });

  it('picks the first by-id *-event-kbd as the default', async () => {
    const devices = await listKeypadDevices(fakeFs(byId, links));
    expect(pickDefaultDevice(devices)?.path).toBe('/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-kbd');
  });

  it('falls back to /dev/input/event* without a by-id directory, and never auto-picks from it', async () => {
    const devices = await listKeypadDevices(fakeFs({
      '/dev/input': ['event10', 'event2', 'mice', 'event3'],
      '/proc/bus/input/devices': PROC,
    }));
    expect(devices.map((d) => d.path)).toEqual(['/dev/input/event2', '/dev/input/event3', '/dev/input/event10']);
    expect(devices[0]).toMatchObject({ name: 'MOSART Semi. 2.4G Keyboard Mouse', kind: 'kbd' });
    expect(pickDefaultDevice(devices)).toBeNull();
  });

  it('survives a missing /proc file and an empty system', async () => {
    expect(await listKeypadDevices(fakeFs({}))).toEqual([]);
    const devices = await listKeypadDevices(fakeFs({ '/dev/input/by-id': ['usb-X-event-kbd'] }));
    expect(devices).toEqual([{ path: '/dev/input/by-id/usb-X-event-kbd', name: null, kind: 'kbd' }]);
  });
});
