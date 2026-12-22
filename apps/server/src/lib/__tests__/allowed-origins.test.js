/* eslint-env jest */
import { parseAllowedOrigins, getSocketCorsOptions, createCorsMiddleware } from '../allowed-origins';

describe('parseAllowedOrigins', () => {
  test('defaults to an empty list', () => {
    expect(parseAllowedOrigins(undefined)).toEqual({ origins: [], invalid: [] });
    expect(parseAllowedOrigins([])).toEqual({ origins: [], invalid: [] });
  });

  test('normalizes and de-duplicates origins', () => {
    const { origins, invalid } = parseAllowedOrigins([
      'http://192.168.1.50:3000', 'http://192.168.1.50:3000/', 'HTTPS://Pendant.local', 'http://192.168.1.50:3000'
    ]);
    expect(origins).toEqual(['http://192.168.1.50:3000', 'https://pendant.local']);
    expect(invalid).toEqual([]);
  });

  test('rejects wildcards, paths, other schemes and non-strings', () => {
    const entries = ['*', 'http://a.b/path', 'ftp://a.b', 'a.b', 42, '', 'http://u:p@a.b'];
    const { origins, invalid } = parseAllowedOrigins(entries);
    expect(origins).toEqual([]);
    expect(invalid).toHaveLength(entries.length);
  });

  test('rejects a non-array value', () => {
    expect(parseAllowedOrigins('http://a.b').invalid).toEqual(['http://a.b']);
  });
});

describe('getSocketCorsOptions', () => {
  test('no CORS options by default', () => {
    expect(getSocketCorsOptions([])).toBeUndefined();
  });

  test('passes the allowlist through', () => {
    expect(getSocketCorsOptions(['http://a.b'])).toMatchObject({ origin: ['http://a.b'], credentials: false });
  });
});

describe('createCorsMiddleware', () => {
  const run = (origins, req) => {
    const headers = {};
    const res = {
      setHeader: (k, v) => { headers[k] = v; },
      append: (k, v) => { headers[k] = v; },
      status: jest.fn(() => res),
      end: jest.fn()
    };
    const next = jest.fn();
    createCorsMiddleware(origins)({ method: 'GET', headers: {}, ...req }, res, next);
    return { headers, res, next };
  };

  test('sends nothing without a configured list', () => {
    const { headers, next } = run([], { headers: { origin: 'http://a.b' } });
    expect(headers).toEqual({});
    expect(next).toHaveBeenCalled();
  });

  test('sends nothing for an origin that is not listed', () => {
    const { headers, next } = run(['http://a.b'], { headers: { origin: 'http://evil.example' } });
    expect(headers).toEqual({});
    expect(next).toHaveBeenCalled();
  });

  test('allows a listed origin', () => {
    const { headers, next } = run(['http://a.b'], { headers: { origin: 'http://a.b' } });
    expect(headers['Access-Control-Allow-Origin']).toBe('http://a.b');
    expect(next).toHaveBeenCalled();
  });

  test('answers the preflight of a listed origin', () => {
    const { headers, res, next } = run(['http://a.b'], {
      method: 'OPTIONS',
      headers: { origin: 'http://a.b', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' }
    });
    expect(headers['Access-Control-Allow-Headers']).toBe('authorization');
    expect(res.status).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });
});
