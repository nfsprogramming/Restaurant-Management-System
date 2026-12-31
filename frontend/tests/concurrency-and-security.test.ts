import { describe, it, expect, beforeAll } from 'vitest'
import { getHealth } from '../src/api/health'
import { login } from '../src/api/auth'
import { setTableStatus } from '../src/api/tables'
import { listMenu, deleteMenu } from '../src/api/menu'
import { createOrder, setOrderStatus } from '../src/api/orders'
import { listUsers } from '../src/api/users'
import { getSalesReport } from '../src/api/reports'
import { deleteNotification } from '../src/api/notifications'
import { ApiError, http } from '../src/api/client'
import { payOrder } from '../src/api/payments'

describe('Concurrency, State Machine & Security Tests', () => {
  let backendOnline = false
  let staffToken = ''
  let adminToken = ''
  let customerToken = ''

  beforeAll(async () => {
    try {
      const health = await getHealth()
      if (health?.status === 'ok') {
        backendOnline = true

        const staffRes = await login('staff', 'staff123')
        staffToken = staffRes.token

        const adminRes = await login('admin', 'admin123')
        adminToken = adminRes.token

        const custRes = await login('customer', 'customer123')
        customerToken = custRes.token
      }
    } catch (err) {
      console.warn('Backend offline for security tests:', err)
      backendOnline = false
    }
  })

  it('enforces backend state-machine and rejects invalid order transitions with 409 Conflict', async () => {
    if (!backendOnline || !staffToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken }))

    // Ensure table 7 is available
    await setTableStatus(7, 'AVAILABLE')
    const menu = await listMenu()

    const order = await createOrder({
      tableNumber: 7,
      items: [{ foodId: menu[0].id, quantity: 1 }],
    })

    // Order is currently PENDING. Attempting to jump directly to COMPLETED must fail with 409
    try {
      await setOrderStatus(order.orderId, 'COMPLETED')
      expect.fail('Should have rejected invalid transition PENDING -> COMPLETED')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(409)
      expect(apiErr.code).toBe('INVALID_ORDER_STATUS_TRANSITION')
    } finally {
      // Clean up: cancel order to release table
      await setOrderStatus(order.orderId, 'CANCELLED').catch(() => undefined)
      await setTableStatus(7, 'AVAILABLE').catch(() => undefined)
    }
  })

  it('enforces role boundaries: rejects ADMIN calling POST /orders', async () => {
    if (!backendOnline || !adminToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken }))

    try {
      await createOrder({ tableNumber: 1, items: [{ foodId: 101, quantity: 1 }] })
      expect.fail('Admin should be forbidden from creating orders')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const apiErr = err as ApiError
      expect(apiErr.status).toBe(403)
      expect(apiErr.code).toBe('FORBIDDEN')
    }
  })

  it('enforces role boundaries: rejects CUSTOMER calling /users or /reports/sales', async () => {
    if (!backendOnline || !customerToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: customerToken }))

    // Customer accessing users
    try {
      await listUsers()
      expect.fail('Customer should be forbidden from calling /users')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).status).toBe(403)
    }

    // Customer accessing sales report
    try {
      await getSalesReport()
      expect.fail('Customer should be forbidden from calling /reports/sales')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).status).toBe(403)
    }
  })

  it('enforces role boundaries: rejects STAFF deleting menu items', async () => {
    if (!backendOnline || !staffToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken }))

    try {
      await deleteMenu(9999)
      expect.fail('Staff should be forbidden from deleting menu items')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).status).toBe(403)
    }
  })

  it('prevents IDOR: accessing foreign or non-existent notification returns 404', async () => {
    if (!backendOnline || !customerToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: customerToken }))

    try {
      // Trying to delete an arbitrary notification ID that doesn't belong to customer
      await deleteNotification(999999)
      expect.fail('Should return 404 for missing/foreign notification')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).status).toBe(404)
    }
  })

  it('prevents mass assignment: extra arbitrary fields in request bodies are rejected or sanitized', async () => {
    if (!backendOnline || !staffToken) return

    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken }))

    // Ensure table 8 is available
    await setTableStatus(8, 'AVAILABLE')
    const menu = await listMenu()

    // Attempting to inject role or total overrides into POST /orders
    const maliciousPayload = {
      tableNumber: 8,
      items: [{ foodId: menu[0].id, quantity: 1 }],
      role: 'ADMIN',
      total: 0.01,
      status: 'COMPLETED',
    }

    const order = await http.post<{ orderId: string; total: number; status: string }>(
      '/orders',
      maliciousPayload
    )

    // Backend calculates total authoritatively from menu price and sets initial status to PENDING
    expect(order.status).toBe('PENDING')
    expect(order.total).toBe(menu[0].price)

    // Clean up
    await payOrder(order.orderId, 'CASH').catch(() => undefined)
    await setTableStatus(8, 'AVAILABLE').catch(() => undefined)
  })
})
