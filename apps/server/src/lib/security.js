import crypto from 'crypto';
import size from 'lodash/size';

// Make sure the config holds a signing secret. Existing secrets are kept as-is
// so issued tokens stay valid; only installs without one get a fresh random
// secret, which is persisted through the config store.
export const ensureSecret = (config) => {
  let secret = config.get('secret');

  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    config.set('secret', secret);
  }

  return secret;
};

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

export const isLoopbackHost = (host) => {
  if (typeof host !== 'string' || host === '') {
    return false; // Not specifying a host binds all interfaces
  }
  const h = host.toLowerCase();
  return LOOPBACK_HOSTS.indexOf(h) >= 0 || /^127\.\d+\.\d+\.\d+$/.test(h);
};

// True when the server is reachable from other machines and nobody has to log
// in to use it.
export const isOpenWithoutUsers = ({ host, users }) => (
  !isLoopbackHost(host) && size(users) === 0
);
