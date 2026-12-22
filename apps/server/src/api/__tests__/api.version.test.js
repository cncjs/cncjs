/* eslint-env jest */
import request from 'superagent';
import { getLatestVersion } from '../api.version';

jest.mock('registry-url', () => () => 'https://registry.example/');
jest.mock('registry-auth-token', () => () => null);
jest.mock('superagent', () => ({ get: jest.fn() }));

const makeRes = () => {
  const res = { statusCode: 200, payload: undefined };
  res.status = (code) => {
 res.statusCode = code; return res;
};
  res.send = (payload) => {
 res.payload = payload; return res;
};
  return res;
};

const respondWith = (err, response) => {
  request.get.mockReturnValue({
    set: () => ({ end: (cb) => cb(err, response) })
  });
};

describe('api.version getLatestVersion', () => {
  test('returns the latest version info including its publish time', () => {
    respondWith(null, {
      body: {
        'dist-tags': { latest: '2.0.0' },
        time: { '2.0.0': '2026-01-01T00:00:00.000Z' },
        versions: { '2.0.0': { name: 'cncjs', version: '2.0.0', description: 'd', homepage: 'h', extra: 1 } }
      }
    });
    const res = makeRes();
    expect(() => getLatestVersion({}, res)).not.toThrow();
    expect(res.payload).toEqual({
      time: '2026-01-01T00:00:00.000Z', name: 'cncjs', version: '2.0.0', description: 'd', homepage: 'h'
    });
  });

  test('reads `body` defined on the response prototype (superagent >= 4)', () => {
    class Response {
      get body() {
        return {
          'dist-tags': { latest: '2.0.0' },
          time: {},
          versions: { '2.0.0': { name: 'cncjs', version: '2.0.0' } }
        };
      }
    }
    respondWith(null, new Response());
    const res = makeRes();
    getLatestVersion({}, res);
    expect(res.payload).toMatchObject({ name: 'cncjs', version: '2.0.0' });
  });

  test('copes with an empty registry response', () => {
    respondWith(null, { body: {} });
    const res = makeRes();
    getLatestVersion({}, res);
    expect(res.statusCode).toBe(200);
  });

  test('reports a registry failure as 502', () => {
    respondWith({ code: 'ECONNREFUSED' }, undefined);
    const res = makeRes();
    getLatestVersion({}, res);
    expect(res.statusCode).toBe(502);
    expect(res.payload).toMatchObject({ code: 'EUPSTREAM' });
  });
});
