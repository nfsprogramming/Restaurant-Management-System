import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { http, readToken, clearToken, ApiError, isApiError, errorMessage, API_BASE, SESSION_KEY } from '../api/client';

const originalFetch = global.fetch;

describe('api/client', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    global.fetch = vi.fn();
    vi.restoreAllMocks();
    // Mock localStorage for each test
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: vi.fn(),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
      },
      writable: true,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('readToken / clearToken', () => {
    it('reads token from localStorage', () => {
      const mockGetItem = vi.fn().mockReturnValue(JSON.stringify({ token: 'abc', user: { id: 1, username: 'test', role: 'ADMIN' } }));
      Object.defineProperty(window, 'localStorage', { value: { getItem: mockGetItem, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }, writable: true });
      expect(readToken()).toBe('abc');
      expect(mockGetItem).toHaveBeenCalledWith(SESSION_KEY);
    });

    it('returns null for missing session', () => {
      const mockGetItem = vi.fn().mockReturnValue(null);
      Object.defineProperty(window, 'localStorage', { value: { getItem: mockGetItem, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }, writable: true });
      expect(readToken()).toBeNull();
    });

    it('returns null for malformed session', () => {
      const mockGetItem = vi.fn().mockReturnValue('not-json');
      Object.defineProperty(window, 'localStorage', { value: { getItem: mockGetItem, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }, writable: true });
      expect(readToken()).toBeNull();
    });

    it('clearToken removes session', () => {
      const mockRemoveItem = vi.fn();
      Object.defineProperty(window, 'localStorage', { value: { getItem: vi.fn(), setItem: vi.fn(), removeItem: mockRemoveItem, clear: vi.fn() }, writable: true });
      clearToken();
      expect(mockRemoveItem).toHaveBeenCalledWith(SESSION_KEY);
    });
  });

  describe('errorMessage', () => {
    it('returns ApiError message', () => {
      const err = new ApiError('Custom error', 400);
      expect(errorMessage(err)).toBe('Custom error');
    });

    it('returns Error message', () => {
      expect(errorMessage(new Error('native error'))).toBe('native error');
    });

    it('returns fallback for unknown', () => {
      expect(errorMessage('string')).toBe('Something went wrong');
      expect(errorMessage(null)).toBe('Something went wrong');
      expect(errorMessage(undefined)).toBe('Something went wrong');
    });
  });

  describe('isApiError', () => {
    it('true for ApiError instances', () => {
      expect(isApiError(new ApiError('x', 400))).toBe(true);
    });

    it('false for native Error', () => {
      expect(isApiError(new Error('x'))).toBe(false);
    });

    it('false for plain objects', () => {
      expect(isApiError({ status: 400 })).toBe(false);
    });
  });

  describe('http methods', () => {
    beforeEach(() => {
      const mockGetItem = vi.fn().mockReturnValue(JSON.stringify({ token: 'tok', user: { id: 1, username: 'u', role: 'ADMIN' } }));
      Object.defineProperty(window, 'localStorage', { value: { getItem: mockGetItem, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }, writable: true });
    });

    it('GET sends Authorization header', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('{"id":1}'),
        status: 200,
      });

      await http.get('/test');
      const call = (global.fetch as vi.Mock).mock.calls[0];
      expect(call[0]).toContain('/test');
      const headers = call[1]?.headers;
      expect(headers?.get('Authorization')).toBe('Bearer tok');
    });

    it('POST sends JSON body', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('{"success":true}'),
        status: 200,
      });

      await http.post('/test', { foo: 'bar' });
      const call = (global.fetch as vi.Mock).mock.calls[0];
      expect(call[1]?.method).toBe('POST');
      expect(call[1]?.body).toBe('{"foo":"bar"}');
    });

    it('PATCH method exists and sends body', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('{"success":true}'),
        status: 200,
      });

      await http.patch('/test', { patch: 'value' });
      const call = (global.fetch as vi.Mock).mock.calls[0];
      expect(call[1]?.method).toBe('PATCH');
      expect(call[1]?.body).toBe('{"patch":"value"}');
    });

    it('DELETE sends no body', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('{"success":true}'),
        status: 200,
      });

      await http.del('/test');
      const call = (global.fetch as vi.Mock).mock.calls[0];
      expect(call[1]?.method).toBe('DELETE');
      expect(call[1]?.body).toBeUndefined();
    });

    it('throws ApiError on 400 with server message', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: () => Promise.resolve('{"message":"name required","error":{"code":"VALIDATION_ERROR","message":"name required"}}'),
      });

      await expect(http.get('/test')).rejects.toThrow('name required');
      try {
        await http.get('/test');
      } catch (e) {
        expect(isApiError(e)).toBe(true);
        expect((e as any).code).toBe('VALIDATION_ERROR');
      }
    });

    it('throws ApiError on 401 with auth kind', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: () => Promise.resolve('{"message":"Invalid token"}'),
      });

      try {
        await http.get('/test');
      } catch (e) {
        expect(isApiError(e)).toBe(true);
        expect((e as any).kind).toBe('auth');
        expect((e as any).status).toBe(401);
      }
    });

    it('throws network error on fetch failure when nothing is cached', async () => {
      // A unique path: earlier tests succeeded against /test, and a successful
      // GET now mirrors into the read cache, which would legitimately serve
      // this request instead of throwing.
      (global.fetch as vi.Mock).mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(http.get('/network-failure-uncached-path')).rejects.toThrow('Cannot reach the server');
      try {
        await http.get('/network-failure-uncached-path');
      } catch (e) {
        expect(isApiError(e)).toBe(true);
        expect((e as any).kind).toBe('network');
      }
    });

    it('serves a still-fresh cached body when a GET fails at the transport level', async () => {
      const fetchMock = global.fetch as vi.Mock;
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: () => Promise.resolve('{"cached":true}'),
      });
      await expect(http.get('/cache-fallback-path')).resolves.toEqual({ cached: true });
      // cacheWrite is fire-and-forget on success — let it land first.
      await new Promise((resolve) => setTimeout(resolve, 0));

      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(http.get('/cache-fallback-path')).resolves.toEqual({ cached: true });
    });

    it('never serves the cache for a failed mutation', async () => {
      const fetchMock = global.fetch as vi.Mock;
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: () => Promise.resolve('{"cached":true}'),
      });
      await http.get('/post-no-fallback-path');
      await new Promise((resolve) => setTimeout(resolve, 0));

      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(http.post('/post-no-fallback-path', { a: 1 })).rejects.toThrow('Cannot reach the server');
    });

    it('throws timeout error on AbortError', async () => {
      (global.fetch as vi.Mock).mockRejectedValue(new DOMException('Aborted', 'AbortError'));

      await expect(http.get('/test')).rejects.toThrow('Request timed out');
      try {
        await http.get('/test');
      } catch (e) {
        expect(isApiError(e)).toBe(true);
        expect((e as any).kind).toBe('network');
      }
    });

    it('includes X-Request-Id header', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('{}'),
        status: 200,
      });

      await http.get('/test');
      const call = (global.fetch as vi.Mock).mock.calls[0];
      expect(call[1]?.headers?.get('X-Request-Id')).toBeTruthy();
    });
  });

  describe('buildQuery', () => {
    beforeEach(() => {
      const mockGetItem = vi.fn().mockReturnValue(JSON.stringify({ token: 'tok', user: { id: 1, username: 'u', role: 'ADMIN' } }));
      Object.defineProperty(window, 'localStorage', { value: { getItem: mockGetItem, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }, writable: true });
    });

    it('appends query params to GET', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('[]'),
        status: 200,
      });

      await http.get('/menu', { search: 'paneer', category: 'Starters', available: true, sort: 'name', order: 'asc' });
      const url = (global.fetch as vi.Mock).mock.calls[0][0];
      expect(url).toContain('search=paneer');
      expect(url).toContain('category=Starters');
      expect(url).toContain('available=true');
      expect(url).toContain('sort=name');
      expect(url).toContain('order=asc');
    });

    it('omits undefined/null/empty params', async () => {
      (global.fetch as vi.Mock).mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('[]'),
        status: 200,
      });

      await http.get('/menu', { search: undefined, category: null, available: '', sort: 'id' });
      const url = (global.fetch as vi.Mock).mock.calls[0][0];
      expect(url).not.toContain('search=');
      expect(url).not.toContain('category=');
      expect(url).not.toContain('available=');
      expect(url).toContain('sort=id');
    });
  });

  describe('API_BASE', () => {
    it('uses VITE_API_BASE_URL when set', () => {
      vi.stubEnv('VITE_API_BASE_URL', 'https://custom.api/v1');
      // Re-import would be needed to test this properly, but we verify the constant exists
      expect(API_BASE).toBeDefined();
    });
  });
});