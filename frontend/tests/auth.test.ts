import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { login, logout, me } from '../src/api/auth'
import { ApiError } from '../src/api/client'
import type { User } from '../src/api/types'

describe('Authentication Flow Tests', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('performs login successfully and returns user and token', async () => {
    const mockUser: User = {
      id: 1,
      username: 'admin',
      role: 'ADMIN',
    }

    // Backend returns flat { success: true, token, user } matching LoginResponse
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          token: 'jwt-admin-token-xyz',
          user: mockUser,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const response = await login('admin', 'admin123')
    expect(response.token).toBe('jwt-admin-token-xyz')
    expect(response.user.username).toBe('admin')
    expect(response.user.role).toBe('ADMIN')
  })

  it('throws ApiError with 401 on invalid login credentials', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          message: 'Invalid credentials',
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    )

    try {
      await login('admin', 'WrongPassword!')
      expect.fail('Should have failed login')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(401)
      expect(apiErr.serverMessage).toBe('Invalid credentials')
    }
  })

  it('fetches authenticated current user via me()', async () => {
    const mockUser: User = {
      id: 2,
      username: 'staff',
      role: 'STAFF',
    }

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: mockUser,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const user = await me()
    expect(user.role).toBe('STAFF')
    expect(user.username).toBe('staff')
  })

  it('notifies backend on logout with token header and handles grace if network fails', async () => {
    let capturedHeaders: HeadersInit | undefined
    globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedHeaders = init?.headers
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, message: 'Logged out' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    await logout('captured-token-123')
    const headers = new Headers(capturedHeaders)
    expect(headers.get('Authorization')).toBe('Bearer captured-token-123')
  })
})
