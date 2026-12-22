/* eslint-env jest */
import settings, { i18nLoadPath } from '../settings';

describe('i18next loadPath', () => {
  it('carries the build id as a query so a new build bypasses cached translation files', () => {
    expect(i18nLoadPath('1.14.1-m4k2x9')).toBe('/i18n/{{lng}}/{{ns}}.json?v=1.14.1-m4k2x9');
  });

  it('encodes the build id', () => {
    expect(i18nLoadPath('a b&c')).toBe('/i18n/{{lng}}/{{ns}}.json?v=a%20b%26c');
  });

  it('keeps the plain path without a build id (development)', () => {
    expect(i18nLoadPath('')).toBe('/i18n/{{lng}}/{{ns}}.json');
    expect(i18nLoadPath(undefined)).toBe('/i18n/{{lng}}/{{ns}}.json');
  });

  it('is wired into the backend options', () => {
    expect(settings.i18next.backend.loadPath).toMatch(/^\/i18n\/\{\{lng\}\}\/\{\{ns\}\}\.json/);
  });
});

describe('i18next loadPath in a production build', () => {
  it('uses process.env.BUILD_ID', () => {
    const previous = process.env.BUILD_ID;
    process.env.BUILD_ID = '9.9.9-abc';
    jest.isolateModules(() => {
      // eslint-disable-next-line global-require
      const fresh = require('../settings').default;
      expect(fresh.i18next.backend.loadPath).toBe('/i18n/{{lng}}/{{ns}}.json?v=9.9.9-abc');
    });
    if (previous === undefined) {
      delete process.env.BUILD_ID;
    } else {
      process.env.BUILD_ID = previous;
    }
  });
});
