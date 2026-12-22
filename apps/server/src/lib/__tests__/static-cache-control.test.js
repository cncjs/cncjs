/* eslint-env jest */
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import serveStatic from 'serve-static';
import { isHashedAsset, staticCacheHeaders } from '../static-cache-control';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

describe('isHashedAsset', () => {
  it('recognises content-hashed build outputs', () => {
    expect(isHashedAsset('/app/main.634cbd2f5ad50e8bb082.bundle.js')).toBe(true);
    expect(isHashedAsset('/app/main.634cbd2f5ad50e8bb082.css')).toBe(true);
    expect(isHashedAsset('/app/01605c59a10b60dc5009.woff')).toBe(true);
  });

  it('treats stable URLs as not hashed', () => {
    ['index.hbs', 'sw.js', 'manifest.webmanifest', 'offline.html', 'main.css', 'favicon.ico', 'resource.json']
      .forEach((name) => expect(isHashedAsset(`/app/${name}`)).toBe(false));
    expect(isHashedAsset('/app/i18n/de/resource.json')).toBe(false);
  });
});

describe('static files served with staticCacheHeaders (production max age)', () => {
  let dir;
  let server;

  const request = (urlPath, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: urlPath, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
    }).on('error', reject);
  });

  beforeAll(() => new Promise((resolve) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-static-'));
    fs.mkdirSync(path.join(dir, 'i18n', 'de'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'i18n', 'de', 'resource.json'), '{}');
    fs.writeFileSync(path.join(dir, 'main.0123456789abcdef0123.bundle.js'), '//');
    fs.writeFileSync(path.join(dir, 'sw.js'), '//');
    fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), '{}');
    fs.writeFileSync(path.join(dir, 'offline.html'), '<html></html>');
    const app = express();
    app.use('/', serveStatic(dir, { maxAge: YEAR_MS, setHeaders: staticCacheHeaders(YEAR_MS) }));
    server = app.listen(0, '127.0.0.1', resolve);
  }));

  afterAll(() => new Promise((resolve) => {
    fs.rmSync(dir, { recursive: true, force: true });
    server.close(resolve);
  }));

  it.each([
    '/i18n/de/resource.json',
    '/sw.js',
    '/manifest.webmanifest',
    '/offline.html',
  ])('revalidates %s (no-cache with an ETag)', async (url) => {
    const res = await request(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers.etag).toBeTruthy();
  });

  it('answers a conditional request for an unchanged translation file with 304', async () => {
    const first = await request('/i18n/de/resource.json');
    const second = await request('/i18n/de/resource.json', { 'If-None-Match': first.headers.etag });
    expect(second.statusCode).toBe(304);
  });

  it('keeps the long cache for hashed bundle assets', async () => {
    const res = await request('/main.0123456789abcdef0123.bundle.js');
    expect(res.headers['cache-control']).toBe(`public, max-age=${YEAR_MS / 1000}, immutable`);
  });

  it('leaves the development setting (max age 0) alone', () => {
    const headers = {};
    staticCacheHeaders(0)({ setHeader: (k, v) => { headers[k] = v; } }, '/app/sw.js');
    expect(headers).toEqual({});
  });
});
