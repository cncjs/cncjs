/* eslint-env jest */
import normalizeBasePath from '../normalize-base-path';

test.each([
  ['', '/'],
  ['/', '/'],
  ['cnc', '/cnc/'],
  ['/cnc', '/cnc/'],
  ['/cnc/', '/cnc/'],
  ['//shop//cnc-1//', '/shop/cnc-1/'],
])('normalizes %j to %j', (value, expected) => {
  expect(normalizeBasePath(value)).toBe(expected);
});

test.each([
  [null],
  [1],
  ['http://example.com/cnc'],
  ['/cnc?a=1'],
  ['/cnc#a'],
  ['/cnc mill/'],
  ['/cnc/../api'],
  ['/:id/'],
  ['/*'],
])('rejects %j', (value) => {
  expect(() => normalizeBasePath(value)).toThrow('Invalid base path');
});
