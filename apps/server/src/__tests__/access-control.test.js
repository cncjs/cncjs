/* eslint-env jest */
import settings from '../config/settings';
import { authorizeIPAddress } from '../access-control';

describe('authorizeIPAddress', () => {
  const originalAllowRemoteAccess = settings.allowRemoteAccess;

  beforeEach(() => {
    settings.allowRemoteAccess = false;
  });

  afterEach(() => {
    settings.allowRemoteAccess = originalAllowRemoteAccess;
  });

  test.each(['127.0.0.1', '10.20.30.40', '192.168.1.5', '::1'])('allows %s', async (ip) => {
    await expect(authorizeIPAddress(ip)).resolves.toBeUndefined();
  });

  test('rejects a public address', async () => {
    await expect(authorizeIPAddress('8.8.8.8')).rejects.toThrow('Unauthorized IP address');
  });

  test('allowRemoteAccess lets any address through', async () => {
    settings.allowRemoteAccess = true;
    await expect(authorizeIPAddress('8.8.8.8')).resolves.toBeUndefined();
  });
});
