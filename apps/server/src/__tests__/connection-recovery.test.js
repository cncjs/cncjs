/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import Hogan from 'hogan.js';
import { readConnectionRecoveryConfig } from 'app/lib/server-watch';
import appMain from '../app';
import settings from '../config/settings';
import config from '../services/configstore';

jest.mock('../services/configstore', () => ({ get: jest.fn() }));
jest.mock('../api', () => new Proxy({}, {
  get: () => new Proxy({}, { get: () => jest.fn() }),
}));
jest.mock('../lib/logger', () => () => ({ debug: jest.fn(), error: jest.fn() }));
jest.mock('serve-favicon', () => () => (req, res, next) => next());
jest.mock('i18next', () => ({ use: jest.fn().mockReturnThis(), init: jest.fn() }));
jest.mock('i18next-http-middleware', () => ({
  LanguageDetector: {}, handle: () => (req, res, next) => next(),
}));

// Keep session files out of the real home directory.
const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-sessions-'));
settings.middleware.session.path = path.join(sessionDir, 'sessions');
afterAll(() => fs.rmSync(sessionDir, { recursive: true, force: true }));

const template = Hogan.compile(fs.readFileSync(path.resolve(__dirname, '../../../web/index.hbs'), 'utf8'));

test.each([
  [undefined, false],
  [null, false],
  [{}, false],
  [{ offlineFallback: false }, false],
  [{ offlineFallback: 'true' }, false],
  [{ offlineFallback: 1 }, false],
  [{ offlineFallback: true }, true],
])('serializes connectionRecovery=%j through the page into the client', (recovery, offlineFallback) => {
  config.get.mockImplementation((key) => {
    if (key === 'secret') {
      return 'test-secret';
    }
    if (key === 'connectionRecovery.offlineFallback') {
      return recovery && recovery.offlineFallback;
    }
    return undefined;
  });
  const app = appMain();
  const route = app.router.stack.find((layer) => layer.route && layer.route.path === '/').route;
  let html;
  route.stack[0].handle({ language: 'en', t: (key) => key }, {
    set: jest.fn(),
    render: (view, locals) => {
      html = template.render(locals);
    },
  });
  const textContent = html.match(/<script id="cncjs-config" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  expect(JSON.parse(textContent)).toEqual({ connectionRecovery: { offlineFallback } });
  const page = { getElementById: (id) => (id === 'cncjs-config' ? { textContent } : null) };
  expect(readConnectionRecoveryConfig(page)).toEqual({ offlineFallback });
});
