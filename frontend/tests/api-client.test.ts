import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  http,
  ApiError,
  readToken,
  clearToken,
  registerSessionExpiredHandler,
  errorMessage,
  isApiError,
} from '../src/api/client'

describe('API Client Unit Tests', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('includes Content-Type and X-Request-Id headers on requests', async () => {
    let capturedHeaders: HeadersInit | undefined
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedHeaders = init?.headers
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { status: 'ok' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    const res = await http.get<{ success: boolean; data: { status: string } }>('/health')
    expect(res).toEqual({ success: true, data: { status: 'ok' } })
    expect(capturedHeaders).toBeDefined()
    const headers = new Headers(capturedHeaders)
    expect(headers.get('Accept')).toBe('application/json')
    // UUID v4 format or uuid pattern
    expect(headers.get('X-Request-Id')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

    // On POST with body, Content-Type must be set
    let postHeaders: HeadersInit | undefined
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      postHeaders = init?.headers
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { id: 'item-1' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })
    await http.post('/items', { name: 'Item' })
    const pHeaders = new Headers(postHeaders)
    expect(pHeaders.get('Content-Type')).toBe('application/json')
  })

  it('attaches Authorization header when auth token exists in rms.session', async () => {
    localStorage.setItem('rms.session', JSON.stringify({ token: 'test-jwt-token-123' }))
    expect(readToken()).toBe('test-jwt-token-123')

    let capturedHeaders: HeadersInit | undefined
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedHeaders = init?.headers
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { user: 'admin' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    await http.get('/auth/me')
    const headers = new Headers(capturedHeaders)
    expect(headers.get('Authorization')).toBe('Bearer test-jwt-token-123')
  })

  it('parses structured backend ApiError envelopes correctly on 400', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: 'Validation failed',
            error: { code: 'VALIDATION_ERROR', message: 'Name is required' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    try {
      await http.post('/categories', { name: '' })
      expect.fail('Should have thrown an ApiError')
    } catch (err) {
      expect(isApiError(err)).toBe(true)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(400)
      expect(apiErr.code).toBe('VALIDATION_ERROR')
      expect(apiErr.serverMessage).toBe('Name is required')
      expect(apiErr.kind).toBe('client')
    }
  })

  it('handles 401 Unauthorized by invoking sessionExpiredHandler', async () => {
    localStorage.setItem('rms.session', JSON.stringify({ token: 'expired-token' }))

    const expiredHandler = vi.fn()
    const unregister = registerSessionExpiredHandler(expiredHandler)

    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: 'Authentication token expired',
            error: { code: 'TOKEN_EXPIRED', message: 'Token expired' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    try {
      await http.get('/orders')
      expect.fail('Should have thrown ApiError on 401')
    } catch (err) {
      expect(isApiError(err)).toBe(true)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(401)
      expect(apiErr.kind).toBe('auth')
      expect(expiredHandler).toHaveBeenCalledTimes(1)
    } finally {
      unregister()
    }
  })

  it('handles 403 Forbidden with exact backend error message and code', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: 'Insufficient role: requires ADMIN',
            error: { code: 'FORBIDDEN', message: 'Insufficient role: requires ADMIN' },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    try {
      await http.get('/users')
      expect.fail('Should have thrown ApiError on 403')
    } catch (err) {
      expect(isApiError(err)).toBe(true)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(403)
      expect(apiErr.code).toBe('FORBIDDEN')
      expect(apiErr.serverMessage).toBe('Insufficient role: requires ADMIN')
      expect(apiErr.message).toBe('Insufficient role: requires ADMIN')
    }
  })

  it('handles 404, 409, and 500 status codes appropriately', async () => {
    // 404
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'Order not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    )
    await expect(http.get('/orders/non-existent')).rejects.toThrow('Order not found')

    // 409 Conflict
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          message: 'Table number 101 already exists',
          error: { code: 'CONFLICT' },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )
    )
    await expect(http.post('/tables', { tableNumber: '101', capacity: 4 })).rejects.toThrow(
      'Table number 101 already exists'
    )

    // 500 Internal error: friendly message is 'Server error. Please try again.', serverMessage has detail
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, message: 'Database connection failed' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      )
    )
    try {
      await http.get('/reports/sales')
      expect.fail('Should have thrown 500 error')
    } catch (err) {
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(500)
      expect(apiErr.message).toBe('Server error. Please try again.')
      expect(apiErr.serverMessage).toBe('Database connection failed')
      expect(apiErr.kind).toBe('server')
    }
  })

  it('serializes query parameters including filtering out undefined and null', async () => {
    let capturedUrl = ''
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      capturedUrl = url
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    })

    await http.get('/orders', {
      status: 'PENDING',
      page: 2,
      limit: 20,
      emptyStr: '',
      nullVal: null,
      undefVal: undefined,
    })

    expect(capturedUrl).toContain('status=PENDING')
    expect(capturedUrl).toContain('page=2')
    expect(capturedUrl).toContain('limit=20')
    expect(capturedUrl).not.toContain('emptyStr')
    expect(capturedUrl).not.toContain('nullVal')
    expect(capturedUrl).not.toContain('undefVal')
  })

  it('formats human error messages correctly using errorMessage() utility', () => {
    expect(errorMessage(new ApiError('Backend error', 400))).toBe('Backend error')
    expect(errorMessage(new Error('Standard JS error'))).toBe('Standard JS error')
    expect(errorMessage('unknown string error')).toBe('Something went wrong')
  })

  it('clears token cleanly via clearToken()', () => {
    localStorage.setItem('rms.session', JSON.stringify({ token: 'abc' }))
    expect(readToken()).toBe('abc')
    clearToken()
    expect(readToken()).toBeNull()
  })
})
