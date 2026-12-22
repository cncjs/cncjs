import fs from 'node:fs';
import path from 'node:path';

export const USER_CONFIG_FILENAME = 'cnc.json';
export const MAX_USER_CONFIG_BYTES = 10 * 1024 * 1024;

// Only pages served by the embedded CNCjs server may talk to the main process.
export const isTrustedSender = (event, trustedOrigin) => {
  if (!trustedOrigin) {
    return false;
  }
  const frame = event?.senderFrame;
  // Ignore calls from sub frames
  if (!frame || frame.parent) {
    return false;
  }
  try {
    return new URL(frame.url).origin === trustedOrigin;
  } catch (err) {
    return false;
  }
};

// Throws when `content` is not a JSON object string of a sane size.
export const validateUserConfig = (content) => {
  if (typeof content !== 'string') {
    throw new TypeError('The user config must be a string');
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_USER_CONFIG_BYTES) {
    throw new RangeError('The user config is too large');
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new SyntaxError('The user config must be valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('The user config must be a JSON object');
  }
};

/**
 * Registers the IPC handlers used by `preload.js`.
 * `getTrustedOrigin` returns the origin of the embedded server (or null while it is not running).
 */
export const registerUserConfigHandlers = ({ ipcMain, userDataPath, getTrustedOrigin, fsImpl = fs }) => {
  const configPath = path.join(userDataPath, USER_CONFIG_FILENAME);
  const assertTrusted = (event) => {
    if (!isTrustedSender(event, getTrustedOrigin())) {
      throw new Error('Untrusted IPC sender');
    }
  };

  ipcMain.handle('read-user-config', (event) => {
    assertTrusted(event);
    if (!fsImpl.existsSync(configPath)) {
      return '{}';
    }
    return fsImpl.readFileSync(configPath, 'utf8');
  });

  ipcMain.handle('write-user-config', (event, content) => {
    assertTrusted(event);
    validateUserConfig(content);
    // Write atomically so a crash cannot leave a truncated file behind
    const tmpPath = `${configPath}.tmp`;
    fsImpl.writeFileSync(tmpPath, content);
    fsImpl.renameSync(tmpPath, configPath);
  });
};

export const isHttpUrl = (url) => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch (err) {
    return false;
  }
};

// Navigation and new-window guards. `openExternal` is only called for http(s) URLs.
export const secureWebContents = (webContents, { getTrustedOrigin, openExternal }) => {
  const openIfHttp = (url) => {
    if (isHttpUrl(url)) {
      openExternal(url);
    }
  };

  webContents.setWindowOpenHandler(({ url }) => {
    openIfHttp(url);
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    let origin = null;
    try {
      origin = new URL(url).origin;
    } catch (err) {
      // fall through: treated as foreign
    }
    if (origin && origin === getTrustedOrigin()) {
      return;
    }
    event.preventDefault();
    openIfHttp(url);
  });

  webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
};
