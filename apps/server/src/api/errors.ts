/**
 * Error contract of the REST API (PLAN 2.7b).
 *
 * Every failing `/api` route answers `{ code, message, details? }` with the matching HTTP status.
 * `msg` repeats `message` for the older clients that read it; new code reads `message`.
 *
 * `code` values:
 * - EINVAL        400  the request is malformed (`details` lists the offending fields)
 * - EAUTH         401  authentication failed
 * - ENOENT        404  the record, file or controller does not exist
 * - EEXIST        409  the target already exists
 * - EPRECOND      412  a precondition of the request failed (wrong old password)
 * - ETOOLARGE     413  the payload exceeds the limit
 * - EBADEXTENSION 415  unsupported content type or file extension
 * - EIO           500  the server failed to read or write (configuration file, disk)
 * - EINTERNAL     500  unexpected failure
 * - ENOSPC        507  no space left on the device
 * The watch directory also reports its own codes: EINVALIDNAME, ENOTCONFIGURED, ENOTFILE, EPARTIAL.
 */
import settings from '../config/settings';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  /** Deprecated alias of `message`. */
  msg: string;
  [extra: string]: unknown;
}

/** The part of an Express response that the API layer uses. */
export interface ApiResponse {
  status(code: number): ApiResponse;
  send(body?: unknown): unknown;
}

export interface ApiRequest {
  body?: any;
  query?: any;
  params?: any;
  is?(type: string): string | false | null;
  [key: string]: any;
}

export const STATUS_BY_CODE: Record<string, number> = {
  EINVAL: 400,
  EAUTH: 401,
  ENOENT: 404,
  EEXIST: 409,
  EPRECOND: 412,
  ETOOLARGE: 413,
  EBADEXTENSION: 415,
  EIO: 500,
  EINTERNAL: 500,
  ENOSPC: 507,
};

export class ApiError extends Error {
  status: number;

  code: string;

  details?: unknown;

  extra?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: unknown, extra?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.extra = extra;
  }
}

export const errorBody = (code: string, message: string, details?: unknown, extra?: Record<string, unknown>): ApiErrorBody => {
  const body: ApiErrorBody = { code, message, msg: message };
  if (details !== undefined) {
    body.details = details;
  }
  return { ...extra, ...body };
};

/**
 * Sends the error response. `extra` adds top-level fields that existing clients depend on
 * (`exists`, `suggestedName` of a 409 upload); it cannot override `code`, `message` or `details`.
 */
export const sendError = (
  res: ApiResponse,
  status: number,
  code: string,
  message: string,
  details?: unknown,
  extra?: Record<string, unknown>,
): void => {
  res.status(status).send(errorBody(code, message, details, extra));
};

export const sendApiError = (res: ApiResponse, err: ApiError): void => {
  sendError(res, err.status, err.code, err.message, err.details, err.extra);
};

/** Express error middleware for `/api`: body-parser failures and anything a route let through. */
export const apiErrorHandler = (err: any, req: ApiRequest, res: ApiResponse, next: (err?: unknown) => void): void => {
  if (!err) {
    next();
    return;
  }
  if (err instanceof ApiError) {
    sendApiError(res, err);
    return;
  }
  // body-parser: malformed JSON (400), oversized body (413), unsupported charset/encoding (415)
  const status = Number(err.status || err.statusCode);
  if (status >= 400 && status < 500 && typeof err.type === 'string') {
    if (status === 413) {
      sendError(res, 413, 'ETOOLARGE', 'Payload too large');
    } else if (status === 415) {
      sendError(res, 415, 'EBADEXTENSION', 'Unsupported content type');
    } else {
      sendError(res, status, 'EINVAL', 'Malformed request body');
    }
    return;
  }
  next(err);
};

export const sendNotFound = (res: ApiResponse, message = 'Not found'): void => {
  sendError(res, 404, 'ENOENT', message);
};

/** The configuration file could not be written. */
export const sendSaveFailed = (res: ApiResponse): void => {
  sendError(res, 500, 'EIO', 'Failed to save ' + JSON.stringify((settings as any).rcfile));
};
