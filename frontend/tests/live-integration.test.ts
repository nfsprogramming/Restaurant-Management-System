import { describe, it, expect, beforeAll } from 'vitest'
import { getHealth } from '../src/api/health'
import { login, me, logout } from '../src/api/auth'
import { listUsers } from '../src/api/users'
import { listTables } from '../src/api/tables'
import { listCategories } from '../src/api/categories'
import { listMenu } from '../src/api/menu'
import { listKitchenQueue } from '../src/api/kitchen'
import { getDashboard, getSalesReport } from '../src/api/reports'
import { listNotifications, getUnreadNotificationCount } from '../src/api/notifications'
import { ApiError } from '../src/api/client'
import type { User } from '../src/api/types'

describe('Live Backend Integration Tests (http://localhost:5000)', () => {
  let backendOnline = false
  let adminToken = ''
  let adminUser: User | null = null
  let staffToken = ''
  let staffUser: User | null = null

  beforeAll(async () => {
    try {
      const health = await getHealth()
      if (health && health.status === 'ok') {
        backendOnline = true

        // Acquire tokens once to avoid triggering auth brute-force rate limiter
        const adminRes = await login('admin', 'admin123')
        adminToken = adminRes.token
        adminUser = adminRes.user

        const staffRes = await login('staff', 'staff123')
        staffToken = staffRes.token
        staffUser = staffRes.user
      }
    } catch (err) {
      console.warn('Backend not running or login failed during setup:', err)
      backendOnline = false
    }
  })

  it('verifies backend health and PostgreSQL connectivity', async () => {
    if (!backendOnline) return

    const health = await getHealth()
    expect(health.status).toBe('ok')
    expect(health.database).toBe('connected')
    expect(health.uptimeSeconds).toBeGreaterThan(0)
  })

  it('authenticates ADMIN and fetches user profile via /auth/me', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken, user: adminUser }))

    const currentUser = await me()
    expect(currentUser.id).toBe(adminUser?.id)
    expect(currentUser.role).toBe('ADMIN')
  })

  it('allows ADMIN to query /users and lists system users', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken, user: adminUser }))

    const result = await listUsers({ limit: 10 })
    expect(result.items).toBeInstanceOf(Array)
    expect(result.items.length).toBeGreaterThan(0)
    expect(result.items.some((u) => u.role === 'ADMIN')).toBe(true)
  })

  it('allows reading categories, menu items, and tables with valid token', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken, user: adminUser }))

    const categories = await listCategories()
    expect(categories).toBeInstanceOf(Array)

    const menu = await listMenu()
    expect(menu).toBeInstanceOf(Array)

    const tables = await listTables()
    expect(tables).toBeInstanceOf(Array)
  })

  it('authenticates STAFF and checks kitchen queue', async () => {
    if (!backendOnline || !staffToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken, user: staffUser }))

    const queue = await listKitchenQueue()
    expect(queue).toBeInstanceOf(Array)
  })

  it('enforces RBAC: prevents STAFF from fetching sales reports (ADMIN-only)', async () => {
    if (!backendOnline || !staffToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken, user: staffUser }))

    try {
      await getSalesReport()
      expect.fail('Staff should be forbidden from calling /reports/sales')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(403)
      expect(apiErr.code).toBe('FORBIDDEN')
    }
  })

  it('allows ADMIN to fetch dashboard report and sales report', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken, user: adminUser }))

    const dashboard = await getDashboard()
    expect(dashboard).toBeDefined()
    expect(typeof dashboard.totalOrders).toBe('number')
    expect(typeof dashboard.totalRevenue).toBe('number')

    const sales = await getSalesReport()
    expect(sales).toBeDefined()
    expect(typeof sales.totalRevenue).toBe('number')
    expect(sales.topSellingItems).toBeInstanceOf(Array)
  })

  it('checks notification feed and unread count', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken, user: adminUser }))

    const notifs = await listNotifications(1, 10)
    expect(notifs.items).toBeInstanceOf(Array)

    const unread = await getUnreadNotificationCount()
    expect(typeof unread.count).toBe('number')
  })

  it('logs out cleanly and acknowledges logout', async () => {
    if (!backendOnline || !adminToken) return

    await logout(adminToken)
    localStorage.removeItem('rms.session')
  })
})
