import path from 'path';

// Files whose name carries a content hash (webpack `[name].[contenthash].ext`, hashed font/image assets): the URL changes
// with the content, so they can be cached for a long time. Everything else (index page, service worker, manifest,
// offline page, translations, unhashed images) lives on a stable URL and must be revalidated.
const HASHED_FILE = /(^|[.\-_])[0-9a-f]{16,}\.[a-z0-9]+(\.[a-z]+)?$/i;

export const isHashedAsset = (filePath) => HASHED_FILE.test(path.basename(filePath));

/**
 * `setHeaders` callback for serve-static: hashed bundle assets keep the long `Cache-Control: public, max-age`;
 * every other file gets `no-cache` (the client may store it but must revalidate with the ETag/Last-Modified that
 * serve-static sends, so an unchanged file costs one 304). Without this, a translation file on a stable URL stayed
 * stale for a year on a client that had cached it.
 * @param {number} maxAgeMs the asset max age that serve-static was configured with (0 = no long caching at all)
 */
export const staticCacheHeaders = (maxAgeMs) => (res, filePath) => {
  if (maxAgeMs > 0 && isHashedAsset(filePath)) {
    res.setHeader('Cache-Control', `public, max-age=${Math.floor(maxAgeMs / 1000)}, immutable`);
  } else if (maxAgeMs > 0) {
    res.setHeader('Cache-Control', 'no-cache');
  }
};
