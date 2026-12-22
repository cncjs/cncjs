/* eslint-env jest */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_USER_CONFIG_BYTES,
  isHttpUrl,
  isTrustedSender,
  registerUserConfigHandlers,
  secureWebContents,
  validateUserConfig,
} from '../ipc';

const ORIGIN = 'http://127.0.0.1:8123';
const trustedEvent = { senderFrame: { url: `${ORIGIN}/#/workspace`, parent: null } };

describe('isTrustedSender', () => {
  test('accepts the top frame of the server origin only', () => {
    expect(isTrustedSender(trustedEvent, ORIGIN)).toBe(true);
    expect(isTrustedSender({ senderFrame: { url: 'http://evil.example/', parent: null } }, ORIGIN)).toBe(false);
    expect(isTrustedSender({ senderFrame: { url: 'http://127.0.0.1:9999/', parent: null } }, ORIGIN)).toBe(false);
    expect(isTrustedSender({ senderFrame: { url: ORIGIN + '/', parent: {} } }, ORIGIN)).toBe(false);
    expect(isTrustedSender({ senderFrame: { url: 'not a url', parent: null } }, ORIGIN)).toBe(false);
    expect(isTrustedSender({}, ORIGIN)).toBe(false);
    expect(isTrustedSender(undefined, ORIGIN)).toBe(false);
    expect(isTrustedSender(trustedEvent, null)).toBe(false);
  });
});

describe('validateUserConfig', () => {
  test('accepts a JSON object', () => {
    expect(() => validateUserConfig('{}')).not.toThrow();
    expect(() => validateUserConfig('{"state":{}}')).not.toThrow();
  });

  test.each([undefined, null, 42, {}, '', 'nope', '[]', 'null', '"x"', '1'])('rejects %p', (value) => {
    expect(() => validateUserConfig(value)).toThrow();
  });

  test('rejects oversized content', () => {
    expect(() => validateUserConfig(JSON.stringify({ a: 'x'.repeat(MAX_USER_CONFIG_BYTES) }))).toThrow(/too large/);
  });
});

describe('user config IPC handlers', () => {
  let dir;
  let handlers;
  let origin;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-ipc-'));
    handlers = {};
    origin = ORIGIN;
    registerUserConfigHandlers({
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      userDataPath: dir,
      getTrustedOrigin: () => origin,
    });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('registers exactly the two channels', () => {
    expect(Object.keys(handlers).sort()).toEqual(['read-user-config', 'write-user-config']);
  });

  test('read returns {} when no file exists', () => {
    expect(handlers['read-user-config'](trustedEvent)).toBe('{}');
  });

  test('write then read round-trips and leaves no temp file', () => {
    const content = JSON.stringify({ version: '1', state: { a: 1 } });
    handlers['write-user-config'](trustedEvent, content);
    expect(handlers['read-user-config'](trustedEvent)).toBe(content);
    expect(fs.readdirSync(dir)).toEqual(['cnc.json']);
  });

  test('write rejects invalid content and keeps the old file', () => {
    handlers['write-user-config'](trustedEvent, '{"ok":true}');
    expect(() => handlers['write-user-config'](trustedEvent, 'garbage')).toThrow();
    expect(() => handlers['write-user-config'](trustedEvent, undefined)).toThrow();
    expect(handlers['read-user-config'](trustedEvent)).toBe('{"ok":true}');
  });

  test('rejects untrusted senders', () => {
    const evil = { senderFrame: { url: 'http://evil.example/', parent: null } };
    expect(() => handlers['read-user-config'](evil)).toThrow(/Untrusted/);
    expect(() => handlers['write-user-config'](evil, '{}')).toThrow(/Untrusted/);
    expect(fs.readdirSync(dir)).toEqual([]);
    origin = null;
    expect(() => handlers['read-user-config'](trustedEvent)).toThrow(/Untrusted/);
  });
});

describe('secureWebContents', () => {
  const setup = () => {
    const listeners = {};
    let openHandler;
    const webContents = {
      setWindowOpenHandler: (fn) => { openHandler = fn; },
      on: (name, fn) => { listeners[name] = fn; },
    };
    const openExternal = jest.fn();
    secureWebContents(webContents, { getTrustedOrigin: () => ORIGIN, openExternal });
    return { listeners, openExternal, open: (url) => openHandler({ url }) };
  };

  test('isHttpUrl', () => {
    expect(isHttpUrl('https://cnc.js.org')).toBe(true);
    expect(isHttpUrl('http://localhost')).toBe(true);
    expect(isHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('smb://host/share')).toBe(false);
    expect(isHttpUrl('garbage')).toBe(false);
  });

  test('new windows are denied and only http(s) goes to the browser', () => {
    const { open, openExternal } = setup();
    expect(open('https://cnc.js.org')).toEqual({ action: 'deny' });
    expect(openExternal).toHaveBeenCalledWith('https://cnc.js.org');
    openExternal.mockClear();
    expect(open('file:///Applications/Calculator.app')).toEqual({ action: 'deny' });
    expect(openExternal).not.toHaveBeenCalled();
  });

  test('navigation stays on the server origin', () => {
    const { listeners, openExternal } = setup();
    const same = { preventDefault: jest.fn() };
    listeners['will-navigate'](same, `${ORIGIN}/#/settings`);
    expect(same.preventDefault).not.toHaveBeenCalled();

    const foreign = { preventDefault: jest.fn() };
    listeners['will-navigate'](foreign, 'https://example.com/');
    expect(foreign.preventDefault).toHaveBeenCalled();
    expect(openExternal).toHaveBeenCalledWith('https://example.com/');

    const file = { preventDefault: jest.fn() };
    listeners['will-navigate'](file, 'file:///etc/passwd');
    expect(file.preventDefault).toHaveBeenCalled();
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  test('webviews cannot be attached', () => {
    const { listeners } = setup();
    const event = { preventDefault: jest.fn() };
    listeners['will-attach-webview'](event);
    expect(event.preventDefault).toHaveBeenCalled();
  });
});
