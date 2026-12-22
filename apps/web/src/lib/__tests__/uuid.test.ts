/* eslint-env jest */
import uuid, { v4 } from '../uuid';

describe('uuid v4 shim', () => {
  beforeAll(() => {
    if (!(global as any).crypto?.getRandomValues) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      (global as any).crypto = require('crypto').webcrypto;
    }
  });

  it('produces RFC 4122 v4 strings', () => {
    for (let i = 0; i < 50; i++) {
      expect(v4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it('is unique and exposed as default.v4', () => {
    expect(v4()).not.toBe(v4());
    expect(uuid.v4).toBe(v4);
  });
});
