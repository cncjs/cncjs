/* eslint-env jest */
import { v, validate, route } from '../validation';
import { errorBody, apiErrorHandler } from '../errors';

const makeRes = () => {
  const res = { statusCode: 200, payload: undefined };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (payload) => {
    res.payload = payload;
    return res;
  };
  return res;
};

describe('validator', () => {
  test('string: type, emptiness and length', () => {
    expect(validate(v.string(), 1, 'x').issues).toEqual([{ path: 'x', message: 'must be a string' }]);
    expect(validate(v.string({ nonEmpty: true }), '', 'x').issues).toEqual([{ path: 'x', message: 'must not be empty' }]);
    expect(validate(v.string({ maxLength: 2 }), 'abc', 'x').issues).toHaveLength(1);
    expect(validate(v.string(), '', 'x')).toEqual({ value: '', issues: [] });
  });

  test('number: coercion, integer and range', () => {
    expect(validate(v.number(), '5').issues).toHaveLength(1);
    expect(validate(v.number({ coerce: true }), '5')).toEqual({ value: 5, issues: [] });
    expect(validate(v.number({ coerce: true }), ' ').issues).toHaveLength(1);
    expect(validate(v.number({ integer: true }), 1.5).issues).toHaveLength(1);
    expect(validate(v.number({ min: 1 }), 0).issues).toHaveLength(1);
    expect(validate(v.number({ max: 1 }), 2).issues).toHaveLength(1);
    expect(validate(v.number(), NaN).issues).toHaveLength(1);
    expect(validate(v.number(), Infinity).issues).toHaveLength(1);
  });

  test('object: required and optional fields, unknown keys dropped, paths reported', () => {
    const schema = v.object({ a: v.string(), b: v.optional(v.boolean()), c: v.optional(v.object({ d: v.number() })) });
    expect(validate(schema, { a: 'x', extra: 1 })).toEqual({ value: { a: 'x' }, issues: [] });
    expect(validate(schema, {}, 'body').issues).toEqual([{ path: 'body.a', message: 'is required' }]);
    expect(validate(schema, { a: 'x', b: 'no', c: { d: 'z' } }, 'body').issues).toEqual([
      { path: 'body.b', message: 'must be a boolean' },
      { path: 'body.c.d', message: 'must be a number' },
    ]);
    expect(validate(schema, [], 'body').issues).toEqual([{ path: 'body', message: 'must be an object' }]);
    expect(validate(schema, null, 'body').issues).toHaveLength(1);
  });

  test('array and oneOf', () => {
    expect(validate(v.array(v.string()), ['a', 1], 'l').issues).toEqual([{ path: 'l[1]', message: 'must be a string' }]);
    expect(validate(v.array(v.string(), { maxLength: 1 }), ['a', 'b']).issues).toHaveLength(1);
    expect(validate(v.oneOf(['x', 'y']), 'z').issues).toHaveLength(1);
    expect(validate(v.oneOf(['x', 'y']), 'x').issues).toHaveLength(0);
  });

  test('path and tree reject prototype-polluting keys', () => {
    expect(validate(v.path(), 'a.b.c').issues).toHaveLength(0);
    ['', 'a..b', '__proto__.x', 'a.constructor', 'a.prototype.b', 7].forEach((bad) => {
      expect(validate(v.path(), bad).issues).toHaveLength(1);
    });
    expect(validate(v.tree(), { a: { b: [1, { c: 2 }] } }).issues).toHaveLength(0);
    expect(validate(v.tree(), JSON.parse('{"a":{"__proto__":{"x":1}}}'), 'body').issues).toEqual([
      { path: 'body.a.__proto__', message: 'is not an allowed key' },
    ]);
    expect(validate(v.tree(), JSON.parse('{"a":[{"constructor":1}]}')).issues).toHaveLength(1);
    expect(validate(v.record(), JSON.parse('{"__proto__":1}')).issues).toHaveLength(1);
    expect(validate(v.tree(), []).issues).toHaveLength(1);
  });
});

describe('route()', () => {
  test('answers 400 EINVAL with details and never calls the handler', () => {
    const handler = jest.fn();
    const res = makeRes();
    route({ body: v.object({ a: v.string() }) }, handler)({ body: {} }, res);
    expect(handler).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(400);
    expect(res.payload).toEqual({
      code: 'EINVAL',
      message: 'Invalid request',
      msg: 'Invalid request',
      details: [{ path: 'body.a', message: 'is required' }],
    });
  });

  test('hands the parsed values to the handler as req.valid; a missing body counts as {}', () => {
    const handler = jest.fn();
    route({ query: v.object({ n: v.number({ coerce: true }) }), body: v.object({ a: v.optional(v.string()) }) }, handler)({ query: { n: '3' } }, makeRes());
    expect(handler.mock.calls[0][0].valid).toEqual({ params: undefined, query: { n: 3 }, body: {} });
  });

  test('a thrown error or rejected promise becomes 500 EINTERNAL', async () => {
    const thrown = makeRes();
    route({}, () => {
      throw new Error('boom');
    })({}, thrown);
    expect(thrown.statusCode).toBe(500);
    expect(thrown.payload).toMatchObject({ code: 'EINTERNAL', message: 'Internal server error' });

    const rejected = makeRes();
    route({}, () => Promise.reject(new Error('boom')))({}, rejected);
    await new Promise(resolve => setImmediate(resolve));
    expect(rejected.statusCode).toBe(500);
  });

  test('accept: other content types are answered 415 before validation', () => {
    const handler = jest.fn();
    const res = makeRes();
    route({ accept: ['application/json'], body: v.object({ a: v.string() }) }, handler)({ is: () => false, body: {} }, res);
    expect(res.statusCode).toBe(415);
    expect(res.payload.code).toBe('EBADEXTENSION');
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('error contract', () => {
  test('errorBody keeps msg as an alias and merges extras without overriding the contract fields', () => {
    expect(errorBody('EEXIST', 'taken', { a: 1 }, { exists: true, code: 'x' })).toEqual({
      exists: true, code: 'EEXIST', message: 'taken', msg: 'taken', details: { a: 1 },
    });
  });

  test('apiErrorHandler maps body-parser errors and passes unknown errors on', () => {
    const cases = [
      [{ status: 400, type: 'entity.parse.failed' }, 400, 'EINVAL'],
      [{ status: 413, type: 'entity.too.large' }, 413, 'ETOOLARGE'],
      [{ status: 415, type: 'encoding.unsupported' }, 415, 'EBADEXTENSION'],
    ];
    cases.forEach(([err, status, code]) => {
      const res = makeRes();
      apiErrorHandler(err, {}, res, jest.fn());
      expect(res.statusCode).toBe(status);
      expect(res.payload.code).toBe(code);
    });
    const next = jest.fn();
    const unknown = new Error('x');
    apiErrorHandler(unknown, {}, makeRes(), next);
    expect(next).toHaveBeenCalledWith(unknown);
  });
});
