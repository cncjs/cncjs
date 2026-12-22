/**
 * Minimal `fetch` based request builder with the call chain the API layer used with superagent:
 *
 *   request.post('/api/x').query({ a: 1 }).send({ b: 2 }).end((err, res) => {})
 *
 * `res` is `{ status, ok, headers, text, body }`: `body` is the parsed JSON for JSON responses and `{}` otherwise.
 * HTTP errors (status >= 400) call `end` with `err.status` / `err.response` and the response; network errors call it
 * with the error and no response (like superagent).
 */
import store from '../store';

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
  body: any;
}

export interface HttpError extends Error {
  status?: number;
  response?: HttpResponse;
}

type Callback = (err: HttpError | null, res?: HttpResponse) => void;

const isJSON = (contentType: string | null): boolean => /[/+]json\b/i.test(contentType || '');

export class Request {
  private headers: Record<string, string> = {};

  private params: Array<[string, string]> = [];

  private payload: unknown;

  constructor(public readonly method: string, private readonly url: string) {}

  set(name: string, value: string): this {
    this.headers[name] = value;
    return this;
  }

  query(options?: Record<string, unknown> | string | null): this {
    if (typeof options === 'string') {
      new URLSearchParams(options).forEach((value, key) => this.params.push([key, value]));
    } else if (options) {
      Object.keys(options).forEach((key) => {
        const value = options[key];
        if (value === undefined) {
          return;
        }
        (Array.isArray(value) ? value : [value]).forEach((v) => this.params.push([key, v === null ? '' : String(v)]));
      });
    }
    return this;
  }

  send(data?: unknown): this {
    this.payload = data;
    return this;
  }

  private buildUrl(): string {
    if (this.params.length === 0) {
      return this.url;
    }
    const qs = new URLSearchParams(this.params).toString();
    return this.url + (this.url.includes('?') ? '&' : '?') + qs;
  }

  async execute(): Promise<HttpResponse> {
    const headers = { ...this.headers };
    const init: RequestInit = { method: this.method.toUpperCase(), headers };
    if (this.payload !== undefined && init.method !== 'GET' && init.method !== 'HEAD') {
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
      init.body = typeof this.payload === 'string' ? this.payload : JSON.stringify(this.payload);
    }

    const response = await fetch(this.buildUrl(), init);
    const text = await response.text();
    const resHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      resHeaders[key] = value;
    });
    let body: any = {};
    if (isJSON(response.headers.get('content-type')) && text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = {};
      }
    }
    const res: HttpResponse = { status: response.status, ok: response.ok, headers: resHeaders, text, body };
    if (!response.ok) {
      const err: HttpError = new Error(response.statusText || `HTTP ${response.status}`);
      err.status = response.status;
      err.response = res;
      throw err;
    }
    return res;
  }

  end(callback: Callback): void {
    this.execute().then(
      (res) => callback(null, res),
      (err: HttpError) => callback(err, err.response),
    );
  }
}

const bearer = (request: Request): void => {
  const token = store.get('session.token');
  if (token) {
    request.set('Authorization', 'Bearer ' + token);
  }
};

// Keep requests from being cached: headers plus a "_={timestamp}" query parameter on GET/HEAD
const noCache = (request: Request): void => {
  request.set('Cache-Control', 'no-cache');
  request.set('X-Requested-With', 'XMLHttpRequest');
  if (request.method === 'GET' || request.method === 'HEAD') {
    request.query({ _: Date.now() });
  }
};

const create = (method: string) => (url: string): Request => {
  const request = new Request(method, url);
  bearer(request);
  noCache(request);
  return request;
};

export default {
  get: create('GET'),
  head: create('HEAD'),
  post: create('POST'),
  put: create('PUT'),
  patch: create('PATCH'),
  delete: create('DELETE'),
};
