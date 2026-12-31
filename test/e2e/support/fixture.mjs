import { fork } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';

const PORT = '/virtual/cncjs-e2e';
const PRELOAD = fileURLToPath(new URL('./preload.mjs', import.meta.url));

function startServer(appDir, directory, basePath) {
  const home = path.join(directory, 'home');
  const watch = path.join(directory, 'watch');
  const config = path.join(directory, 'cncrc.json');
  const child = fork(PRELOAD, [
    '--host', '127.0.0.1', '--port', '0',
    '--config', config, '--watch-directory', watch, '--controller', 'Grbl', '--base-path', basePath
  ], {
    cwd: appDir,
    env: {
      ...process.env,
      E2E_APP_DIR: appDir,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      TMPDIR: directory,
      TMP: directory,
      TEMP: directory,
      NODE_ENV: 'development'
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });

  let logs = '';
  const collect = chunk => {
    logs = (logs + chunk.toString()).slice(-16000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  const pending = new Map();
  let nextId = 0;
  let startupSettled = false;
  let resolveStartup;
  let rejectStartup;
  const ready = new Promise((resolve, reject) => {
    resolveStartup = resolve;
    rejectStartup = reject;
  });
  const startupTimer = setTimeout(() => {
    startupSettled = true;
    rejectStartup(new Error(`CNCjs server did not start in time.\n${logs}`));
  }, 20000);

  const fail = error => {
    if (!startupSettled) {
      startupSettled = true;
      clearTimeout(startupTimer);
      rejectStartup(error);
    }
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  };

  child.on('message', message => {
    if (message.type === 'ready' && !startupSettled) {
      startupSettled = true;
      clearTimeout(startupTimer);
      resolveStartup(message.port);
      return;
    }
    if (message.type === 'startup-error') {
      fail(new Error(`CNCjs server failed to start: ${message.error}\n${logs}`));
      return;
    }
    if (message.type !== 'response') {
      return;
    }
    const request = pending.get(message.id);
    if (!request) {
      return;
    }
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) {
      request.reject(new Error(message.error));
    } else {
      request.resolve(message.result);
    }
  });
  child.on('error', fail);
  const closed = new Promise(resolve => {
    child.once('close', (code, signal) => {
      fail(new Error(`CNCjs server exited (${signal || code}).\n${logs}`));
      resolve();
    });
  });

  const request = command => new Promise((resolve, reject) => {
    if (!child.connected) {
      reject(new Error('CNCjs server is not connected'));
      return;
    }
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CNCjs fixture command timed out: ${command}`));
    }, 10000);
    pending.set(id, { resolve, reject, timer });
    child.send({ id, command }, error => {
      if (error && pending.has(id)) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  });

  const stop = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => child.kill('SIGKILL'), 3000);
      try {
        await closed;
      } finally {
        clearTimeout(killTimer);
      }
    } else {
      await closed;
    }
  };

  return { ready, request, stop };
}

const test = base.extend({
  basePath: ['/', { option: true }],
  cnc: async ({ browser, page, basePath }, use, testInfo) => {
    const appDir = process.env.E2E_APP_DIR;
    if (!appDir) {
      throw new Error('E2E_APP_DIR must point to the isolated checkout with output/cncjs already built');
    }

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cncjs-e2e-'));
    const extraContexts = [];
    let server;
    try {
      await Promise.all([
        fs.mkdir(path.join(directory, 'home')),
        fs.mkdir(path.join(directory, 'watch')),
        fs.writeFile(path.join(directory, 'cncrc.json'), JSON.stringify({
          ports: [{ path: PORT, manufacturer: 'CNCjs E2E' }],
          state: { allowAnonymousUsageDataCollection: false, checkForUpdates: false }
        }))
      ]);
      server = startServer(path.resolve(appDir), directory, basePath);
      const httpPort = await server.ready;
      const origin = `http://127.0.0.1:${httpPort}`;
      const initializePage = async clientPage => {
        await clientPage.goto(`${origin}${basePath}`, { waitUntil: 'domcontentloaded' });
        await clientPage.locator('#sidebar').waitFor({ state: 'visible' });
        await clientPage.getByRole('button', { name: 'Refresh ports' }).waitFor({ state: 'visible' });
      };
      await page.context().addCookies([{ name: 'cncjs_e2e_client', value: 'primary', url: origin }]);
      await initializePage(page);

      let screenshotNumber = 0;
      await use({
        page,
        port: PORT,
        newClient: async () => {
          const context = await browser.newContext({ viewport: page.viewportSize() });
          extraContexts.push(context);
          const clientPage = await context.newPage();
          await initializePage(clientPage);
          return { page: clientPage, port: PORT };
        },
        drop: () => server.request('drop'),
        release: () => server.request('release'),
        dropPrimary: () => server.request('dropPrimary'),
        releasePrimary: () => server.request('releasePrimary'),
        closeServerPort: () => server.request('closeServerPort'),
        holdAttach: () => server.request('holdAttach'),
        releaseAttach: () => server.request('releaseAttach'),
        sendStaleAttachAck: () => server.request('sendStaleAttachAck'),
        stats: () => server.request('stats'),
        screenshot: async (name, clientPage = page) => {
          const label = String(name).replace(/\.png$/i, '').replace(/[^a-z0-9_-]+/gi, '-');
          const file = testInfo.outputPath(`${++screenshotNumber}-${label || 'screenshot'}.png`);
          await clientPage.screenshot({ path: file, fullPage: true });
          return file;
        }
      });
    } finally {
      try {
        await Promise.all(extraContexts.map(context => context.close()));
      } finally {
        if (server) {
          await server.stop();
        }
        await fs.rm(directory, { recursive: true, force: true });
      }
    }
  }
});

export { test, expect };
