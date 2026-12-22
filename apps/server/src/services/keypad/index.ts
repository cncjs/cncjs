import fs from 'fs';
import { PassThrough } from 'stream';
import { keyCode, type KeypadDevice } from '@cncjs-next/shared/keypad';
import logger from '../../lib/logger';
import store from '../../store';
import config from '../configstore';
import KeypadService, { type KeypadDeps, type OpenController } from './KeypadService';
import { listKeypadDevices } from './devices';
import { encodeKeyEvent, inputEventSize } from './evdev';

// lib/logger.js is untyped (it exports `{}` to TypeScript)
const log = logger('service:keypad') as unknown as Record<'debug' | 'info' | 'warn', (message: string) => void>;

/**
 * Test seam: with CNCJS_KEYPAD_FAKE=1 the service reads a virtual keypad instead of /dev/input, and a client
 * can press keys with the `keypad:fake` socket event. It exists for the e2e stack only and is never on in production.
 */
export const isFakeKeypad = (): boolean => process.env.CNCJS_KEYPAD_FAKE === '1';

const FAKE_DEVICE: KeypadDevice = {
  path: '/dev/input/by-id/usb-Fake_Keypad-event-kbd',
  name: 'Fake Keypad',
  kind: 'kbd',
};

let service: KeypadService | null = null;
let io: { emit(event: string, ...args: unknown[]): unknown } | null = null;
let fakeStream: PassThrough | null = null;

/** Candidate devices for the settings picker (the virtual one in test mode). */
export const listDevices = (): Promise<KeypadDevice[]> => (
  isFakeKeypad() ? Promise.resolve([FAKE_DEVICE]) : listKeypadDevices()
);

const listControllers = (): OpenController[] => {
  const controllers = store.get('controllers', {}) as Record<string, any>;
  return Object.keys(controllers)
    .filter((port) => controllers[port] && controllers[port].isOpen())
    .map((port) => ({ port, controller: controllers[port] }));
};

const createDeps = (): KeypadDeps => {
  const common = {
    arch: process.arch,
    getConfig: () => config.get('keypad'),
    listControllers,
    publish: (status: unknown) => {
      if (io) {
        io.emit('keypad:status', status);
      }
    },
  };
  if (isFakeKeypad()) {
    log.warn('CNCJS_KEYPAD_FAKE is set: the keypad reads a virtual device (test mode)');
    return {
      ...common,
      platform: 'linux',
      listDevices,
      openDevice: () => {
        const stream = new PassThrough();
        fakeStream = stream;
        process.nextTick(() => stream.emit('open'));
        return stream;
      },
    };
  }
  return {
    ...common,
    platform: process.platform,
    listDevices,
    openDevice: (path) => fs.createReadStream(path, { highWaterMark: inputEventSize() * 64 }),
  };
};

export const getKeypadService = (): KeypadService => {
  if (!service) {
    service = new KeypadService(createDeps());
  }
  return service;
};

const onConfigChange = (): void => {
  // A hand edit of .cncrc (the REST handler reconfigures at once, this catches the rest)
  getKeypadService().reconfigure();
};

export const start = (socketServer: { emit(event: string, ...args: unknown[]): unknown }): void => {
  io = socketServer;
  config.on('change', onConfigChange);
  getKeypadService().start();
};

export const stop = (): void => {
  config.removeListener('change', onConfigChange);
  if (service) {
    service.stop();
  }
  service = null;
  fakeStream = null;
  io = null;
};

interface KeypadSocket {
  id: string;
  emit(event: string, ...args: unknown[]): unknown;
  on(event: string, handler: (...args: any[]) => void): unknown;
}

/** Per-socket part: the status on connect, `keypad:learn`, and the fake key injection in test mode. */
export const attachSocket = (socket: KeypadSocket): void => {
  const keypad = getKeypadService();
  socket.emit('keypad:status', keypad.getStatus());

  socket.on('keypad:learn', (ack?: unknown) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    keypad.learn(socket.id).then(
      (result) => reply(null, result),
      (err) => reply(err),
    );
  });
  socket.on('keypad:learn:cancel', () => {
    keypad.cancelLearn('ERR_KEYPAD_LEARN_CANCELLED', 'Learn cancelled', socket.id);
  });
  socket.on('disconnect', () => {
    keypad.cancelLearn('ERR_KEYPAD_DISCONNECTED', 'The client disconnected', socket.id);
  });

  if (isFakeKeypad()) {
    // `{ key: 'KEY_KP6', value: 1 }`: press (1), release (0) or autorepeat (2) of the virtual keypad
    socket.on('keypad:fake', (event: { key?: string; value?: number } | undefined) => {
      const code = event && typeof event.key === 'string' ? keyCode(event.key) : null;
      const value = event ? event.value : undefined;
      if (fakeStream && code !== null && (value === 0 || value === 1 || value === 2)) {
        fakeStream.write(encodeKeyEvent(code, value));
      }
    });
  }
};

export default {
  start, stop, attachSocket, getKeypadService, listDevices,
};
