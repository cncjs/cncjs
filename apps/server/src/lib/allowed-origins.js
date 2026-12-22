import config from '../services/configstore';

// Opt-in CORS allowlist for third-party pendants that are served from another origin.
// Configured with `"allowedOrigins": ["http://192.168.1.50:3000"]` in the .cncrc file.
// Default (no key, empty list): same-origin only, no CORS headers are sent.

// Normalizes one entry to a bare origin (`scheme://host[:port]`, lower case).
// Returns null when the entry is not a valid http(s) origin.
const normalizeOrigin = (value) => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch (err) {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  // An origin has no credentials, path, query or fragment. A single trailing slash is tolerated.
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    return null;
  }
  return url.origin;
};

// Validates the configured value. Wildcards are rejected on purpose: the REST API and the
// socket are protected by a token, but a wildcard would let any web page in the LAN talk to them.
// @return {{ origins: string[], invalid: string[] }}
export const parseAllowedOrigins = (value) => {
  if (value === undefined || value === null) {
    return { origins: [], invalid: [] };
  }
  if (!Array.isArray(value)) {
    return { origins: [], invalid: [String(value)] };
  }
  const origins = [];
  const invalid = [];
  value.forEach((entry) => {
    const origin = normalizeOrigin(entry);
    if (origin === null) {
      invalid.push(String(entry));
    } else if (!origins.includes(origin)) {
      origins.push(origin);
    }
  });
  return { origins, invalid };
};

export const getAllowedOrigins = (value = config.get('allowedOrigins')) => parseAllowedOrigins(value);

// Options for the Socket.IO server. `undefined` keeps the default (no CORS headers).
export const getSocketCorsOptions = (origins) => {
  if (!origins.length) {
    return undefined;
  }
  return { origin: origins, methods: ['GET', 'POST'], credentials: false };
};

// Express middleware for the REST API (browser pendants sign in via POST /api/signin and send
// a Bearer token). Requests from other origins get no CORS headers, so the browser blocks them.
export const createCorsMiddleware = (origins) => (req, res, next) => {
  const origin = req.headers.origin;
  if (!origins.length || !origin || !origins.includes(origin)) {
    next();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.append('Vary', 'Origin');
  if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Authorization,Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
    return;
  }
  next();
};
