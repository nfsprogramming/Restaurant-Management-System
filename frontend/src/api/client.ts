// Centralized API client — the ONLY place fetch() is allowed in the app.
// Base URL: VITE_API_BASE_URL (fallback http://localhost:5000/api/v1 targets the
// versioned Node.js backend; the legacy unversioned /api surface is retired).
//
// OFFLINE (Novelty 8): successful GETs are mirrored into the read cache; a
// transport failure serves a still-fresh cached body instead of throwing. The
// connectivity store is told when the API is unreachable (a failed fetch) and
// when it answers again (any response, even an error one — the transport
// worked), which drives the OFFLINE <-> RECONNECTING state machine.

import { connectivity } from '../offline/connectivity';
import { cacheRead, cacheWrite } from '../offline/read-cache';

const RAW_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
export const API_BASE = ((RAW_BASE && RAW_BASE.length > 0 ? RAW_BASE : 'http://localhost:5000/api/v1')).replace(/\/+$/, '');

export const SESSION_KEY = 'rms.session';
const TIMEOUT_MS = 10000;

export type ApiErrorKind = 'network' | 'client' | 'server' | 'auth';

export class ApiError extends Error {
  readonly status: number;
  readonly serverMessage: string | undefined;
  /** Machine-readable backend error code, e.g. VALIDATION_ERROR, RATE_LIMITED. */
  readonly code: string | undefined;
  readonly kind: ApiErrorKind;

  constructor(message: string, status: number, serverMessage?: string, kind?: ApiErrorKind, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.serverMessage = serverMessage;
    this.code = code;
    this.kind =
      kind ?? (status === 0 ? 'network' : status === 401 ? 'auth' : status >= 500 ? 'server' : 'client');
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** Human-friendly message for any thrown value. */
export function errorMessage(value: unknown): string {
  if (isApiError(value)) return value.message;
  if (value instanceof Error) return value.message;
  return 'Something went wrong';
}

// --- session expiry hook (registered by AuthContext) -----------------------
type Handler = () => void;
let sessionExpiredHandler: Handler | null = null;

export function registerSessionExpiredHandler(handler: Handler): () => void {
  sessionExpiredHandler = handler;
  return () => {
    if (sessionExpiredHandler === handler) sessionExpiredHandler = null;
  };
}

export function readToken(): string | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string };
    return parsed.token ?? null;
  } catch {
    return null;
  }
}

export function clearToken(): void {
  localStorage.removeItem(SESSION_KEY);
}

// --- backend error body: { success:false, message, error:{code,message} } ---
interface ParsedErrorBody {
  message: string | undefined;
  code: string | undefined;
}

function parseErrorBody(body: unknown): ParsedErrorBody {
  if (!body || typeof body !== 'object') return { message: undefined, code: undefined };
  const record = body as Record<string, unknown>;
  const nested = record.error;
  let code: string | undefined;
  let message: string | undefined;
  if (nested && typeof nested === 'object') {
    const error = nested as Record<string, unknown>;
    if (typeof error.code === 'string' && error.code.length > 0) code = error.code;
    if (typeof error.message === 'string' && error.message.length > 0) message = error.message;
  } else if (typeof nested === 'string' && nested.length > 0) {
    message = nested;
  }
  if (message === undefined && typeof record.message === 'string' && record.message.length > 0) {
    message = record.message;
  }
  return { message, code };
}

export type QueryParams = Record<string, string | number | boolean | undefined | null>;

function buildQuery(params?: QueryParams): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

/**
 * Cache keys are scoped to the logged-in user. Without this, user B reading
 * offline could be served user A's cached notifications — same path, wrong
 * data. Falls back to 'anon' when no session exists. Exported because the
 * offline mutation queue is scoped with the same rule (user B must never
 * drain user A's queued writes).
 */
export function sessionScope(): string {
  let scope = 'anon';
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { user?: { id?: number } };
      if (typeof parsed.user?.id === 'number') scope = `u${parsed.user.id}`;
    }
  } catch {
    // Malformed session — 'anon' scope is the safe default.
  }
  return scope;
}

function scopedCacheKey(path: string): string {
  return `${sessionScope()}:${path}`;
}

function requestId(): string | undefined {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // unavailable in this environment — header is optional
  }
  return undefined;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const id = requestId();
  if (id) headers.set('X-Request-Id', id);
  const token = readToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  const method = (options.method ?? 'GET').toUpperCase();
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers, signal: controller.signal });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    if (!aborted) {
      // A refused/broken connection (not a timeout) means the API is down for
      // this client — mutations must queue from this moment on.
      connectivity.setApiUnreachable(true);
      // ONLY reads fall back to cache: a failed POST /orders must throw, not
      // return the cached GET /orders list pretending to be a created order.
      if (method === 'GET') {
        const cached = await cacheRead(scopedCacheKey(path));
        if (cached !== null) {
          return cached.body as T;
        }
      }
    }
    throw new ApiError(
      aborted ? 'Request timed out. The server took too long to respond.' : 'Cannot reach the server. Check your connection and try again.',
      0,
      undefined,
      'network',
    );
  } finally {
    clearTimeout(timeout);
  }

  // Any response — even 4xx/5xx — proves the transport is alive.
  connectivity.setApiUnreachable(false);

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const parsed = parseErrorBody(body);
    const serverMessage = parsed.message ?? response.statusText ?? 'Request failed';
    if (response.status === 401 && path !== '/auth/login') sessionExpiredHandler?.();
    const kind: ApiErrorKind = response.status === 401 ? 'auth' : response.status >= 500 ? 'server' : 'client';
    throw new ApiError(friendlyStatus(response.status, serverMessage), response.status, serverMessage, kind, parsed.code);
  }

  if (method === 'GET' && response.ok) {
    // Mirror successful reads for offline fallback (fire-and-forget: a cache
    // failure must never fail the request that just succeeded).
    void cacheWrite(scopedCacheKey(path), body);
  }

  return body as T;
}

function friendlyStatus(status: number, serverMessage: string): string {
  if (status >= 500) return 'Server error. Please try again.';
  if (status === 404) return serverMessage || 'Resource not found.';
  if (status === 400) return serverMessage || 'Invalid request.';
  return serverMessage;
}

export const http = {
  get: <T>(path: string, params?: QueryParams) => request<T>(`${path}${buildQuery(params)}`),
  post: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, { ...options, method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, { ...options, method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, { ...options, method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) }),
  del: <T>(path: string, options?: RequestInit) => request<T>(path, { ...options, method: 'DELETE' }),
};
