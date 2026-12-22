/**
 * Tiny request validator for the REST API (PLAN 2.7b). No dependency: the routes need a handful of
 * shapes (strings, booleans, numbers, plain objects, enums) and one error format.
 *
 * A schema is a function `(value, path, issues) => parsed`. It pushes `{path, message}` into `issues`
 * for every violation and returns the (possibly coerced) value. `route()` runs the schemas for
 * `params`, `query` and `body` and hands the parsed result to the handler as `req.valid`.
 */
import logger from '../lib/logger';
import { sendError, sendApiError, ApiError } from './errors';
import type { ApiRequest, ApiResponse } from './errors';

const log = logger('api');

export interface Issue {
  path: string;
  message: string;
}

export type Schema<T> = (value: unknown, path: string, issues: Issue[]) => T;

const OPTIONAL = Symbol('optional');

const fail = (issues: Issue[], path: string, message: string): any => {
  issues.push({ path, message });
  return undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
);

// Keys that must never reach a path based config setter.
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface StringOptions {
  /** Reject the empty string (default false). */
  nonEmpty?: boolean;
  maxLength?: number;
}

export interface NumberOptions {
  integer?: boolean;
  min?: number;
  max?: number;
  /** Also accept a numeric string (query parameters, form fields). */
  coerce?: boolean;
}

export const v = {
  /** Accepts anything. */
  any: (): Schema<unknown> => (value) => value,

  string: ({ nonEmpty = false, maxLength = 1_000_000 }: StringOptions = {}): Schema<string> => (value, path, issues) => {
    if (typeof value !== 'string') {
      return fail(issues, path, 'must be a string');
    }
    if (nonEmpty && value.length === 0) {
      return fail(issues, path, 'must not be empty');
    }
    if (value.length > maxLength) {
      return fail(issues, path, `must be at most ${maxLength} characters`);
    }
    return value;
  },

  boolean: (): Schema<boolean> => (value, path, issues) => {
    if (typeof value !== 'boolean') {
      return fail(issues, path, 'must be a boolean');
    }
    return value;
  },

  number: ({ integer = false, min, max, coerce = false }: NumberOptions = {}): Schema<number> => (value, path, issues) => {
    let n: number = NaN;
    if (typeof value === 'number') {
      n = value;
    } else if (coerce && typeof value === 'string' && value.trim() !== '') {
      n = Number(value);
    }
    if (!Number.isFinite(n)) {
      return fail(issues, path, 'must be a number');
    }
    if (integer && !Number.isInteger(n)) {
      return fail(issues, path, 'must be an integer');
    }
    if (min !== undefined && n < min) {
      return fail(issues, path, `must be at least ${min}`);
    }
    if (max !== undefined && n > max) {
      return fail(issues, path, `must be at most ${max}`);
    }
    return n;
  },

  /** A dotted config path (`a.b.c`): no empty segments and none that could pollute a prototype. */
  path: ({ maxLength = 256 }: { maxLength?: number } = {}): Schema<string> => (value, path, issues) => {
    if (typeof value !== 'string' || value.length === 0) {
      return fail(issues, path, 'must be a non-empty string');
    }
    if (value.length > maxLength) {
      return fail(issues, path, `must be at most ${maxLength} characters`);
    }
    const segments = value.split('.');
    if (segments.some((segment) => segment === '' || FORBIDDEN_KEYS.has(segment))) {
      return fail(issues, path, 'is not a valid path');
    }
    return value;
  },

  /** A plain object of any depth (JSON data). No key at any level may be one that pollutes a prototype. */
  tree: (): Schema<Record<string, unknown>> => (value, path, issues) => {
    if (!isPlainObject(value)) {
      return fail(issues, path, 'must be an object');
    }
    const walk = (node: unknown, at: string, depth: number): void => {
      if (depth > 32) {
        fail(issues, at, 'is nested too deeply');
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((entry, index) => walk(entry, `${at}[${index}]`, depth + 1));
      } else if (isPlainObject(node)) {
        Object.keys(node).forEach((key) => {
          if (FORBIDDEN_KEYS.has(key)) {
            fail(issues, at ? `${at}.${key}` : key, 'is not an allowed key');
            return;
          }
          walk(node[key], at ? `${at}.${key}` : key, depth + 1);
        });
      }
    };
    walk(value, path, 0);
    return value;
  },

  oneOf: <T extends string>(allowed: readonly T[]): Schema<T> => (value, path, issues) => {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      return fail(issues, path, `must be one of: ${allowed.join(', ')}`);
    }
    return value as T;
  },

  /** A plain object whose values all pass `item`; keys that could pollute a prototype are rejected. */
  record: <T>(item: Schema<T> = v.any() as Schema<any>): Schema<Record<string, T>> => (value, path, issues) => {
    if (!isPlainObject(value)) {
      return fail(issues, path, 'must be an object');
    }
    const out: Record<string, T> = {};
    Object.keys(value).forEach((key) => {
      if (FORBIDDEN_KEYS.has(key)) {
        fail(issues, path ? `${path}.${key}` : key, 'is not an allowed key');
        return;
      }
      out[key] = item(value[key], path ? `${path}.${key}` : key, issues);
    });
    return out;
  },

  array: <T>(item: Schema<T>, { maxLength = 10_000 }: { maxLength?: number } = {}): Schema<T[]> => (value, path, issues) => {
    if (!Array.isArray(value)) {
      return fail(issues, path, 'must be an array');
    }
    if (value.length > maxLength) {
      return fail(issues, path, `must have at most ${maxLength} items`);
    }
    return value.map((entry, index) => item(entry, `${path}[${index}]`, issues));
  },

  /**
   * An object with the given fields. Unknown keys are dropped (the routes always ignored them). A field
   * wrapped in `optional()` may be missing or `undefined`; any other field is required.
   */
  object: <S extends Record<string, Schema<any>>>(shape: S): Schema<{ [K in keyof S]: ReturnType<S[K]> }> => (value, path, issues) => {
    if (!isPlainObject(value)) {
      return fail(issues, path, 'must be an object');
    }
    const out: Record<string, unknown> = {};
    Object.keys(shape).forEach((key) => {
      const fieldPath = path ? `${path}.${key}` : key;
      const field = value[key];
      const schema = shape[key];
      if (field === undefined) {
        if (!(OPTIONAL in schema)) {
          fail(issues, fieldPath, 'is required');
        }
        return;
      }
      out[key] = schema(field, fieldPath, issues);
    });
    return out as any;
  },

  /** The field may be missing. A present value must still pass `schema`. */
  optional: <T>(schema: Schema<T>): Schema<T | undefined> => {
    const wrapped: Schema<T | undefined> = (value, path, issues) => (value === undefined ? undefined : schema(value, path, issues));
    (wrapped as any)[OPTIONAL] = true;
    return wrapped;
  },
};

export type Infer<S> = S extends Schema<infer T> ? T : never;

export interface RouteSpec {
  /** Content types the route accepts (`req.is()` names or MIME types); anything else is answered `415` before validation. */
  accept?: string[];
  params?: Schema<any>;
  query?: Schema<any>;
  body?: Schema<any>;
}

export interface Validated<P = any, Q = any, B = any> {
  params: P;
  query: Q;
  body: B;
}

export type RouteHandler = (req: ApiRequest & { valid: Validated }, res: ApiResponse) => unknown;

export const validate = <T>(schema: Schema<T>, value: unknown, root = ''): { value: T; issues: Issue[] } => {
  const issues: Issue[] = [];
  const parsed = schema(value, root, issues);
  return { value: parsed, issues };
};

/** Parses the id parameter of `/:id` routes. */
export const idParams = v.object({ id: v.string({ nonEmpty: true, maxLength: 256 }) });

/** `?paging=1&page=2&pageLength=10`: `paging` is a flag, `page` and `pageLength` positive integers. */
export const pagingQuery = v.object({
  paging: v.optional(v.any()),
  page: v.optional(v.number({ integer: true, min: 1, coerce: true })),
  pageLength: v.optional(v.number({ integer: true, min: 1, max: 1000, coerce: true })),
});

/** Answers `400 EINVAL` with the list of violations. */
export const sendInvalid = (res: ApiResponse, issues: Issue[], message = 'Invalid request'): void => {
  sendError(res, 400, 'EINVAL', message, issues);
};

/**
 * Wraps a route handler: validates `params`, `query` and `body` (a missing body counts as `{}`),
 * answers `400 EINVAL` with the list of violations, and turns thrown errors into the JSON error shape.
 * The handler reads the parsed values from `req.valid`.
 */
export const route = (spec: RouteSpec, handler: RouteHandler) => (req: ApiRequest, res: ApiResponse): void => {
  if (spec.accept && !(typeof req.is === 'function' && spec.accept.some((type) => req.is!(type)))) {
    sendError(res, 415, 'EBADEXTENSION', 'Unsupported content type');
    return;
  }

  const issues: Issue[] = [];
  const valid: Validated = {
    // Issue paths start with their origin: params.id, query.page, body.title
    params: spec.params ? spec.params(req.params || {}, 'params', issues) : req.params,
    query: spec.query ? spec.query(req.query || {}, 'query', issues) : req.query,
    body: spec.body ? spec.body(req.body === undefined || req.body === null ? {} : req.body, 'body', issues) : req.body,
  };
  if (issues.length > 0) {
    sendInvalid(res, issues);
    return;
  }

  const respondError = (err: unknown) => {
    if (err instanceof ApiError) {
      sendApiError(res, err);
      return;
    }
    (log as any).error('Unhandled error in a route:', err);
    sendError(res, 500, 'EINTERNAL', 'Internal server error');
  };

  try {
    const result = handler(Object.assign(req, { valid }), res);
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch(respondError);
    }
  } catch (err) {
    respondError(err);
  }
};
