import { describe, it, expect, vi, beforeEach } from 'vitest'
import { realtimeBus } from '../src/realtime/realtime-events'
import type { RealtimeDomainEvent } from '../src/realtime/realtime-types'

describe('Realtime Sync & Event Bus Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('allows subscribing to invalidation channels and notifies on invalidate', () => {
    const ordersCallback = vi.fn()
    const kitchenCallback = vi.fn()

    const unregOrders = realtimeBus.subscribe('orders', ordersCallback)
    const unregKitchen = realtimeBus.subscribe('kitchen', kitchenCallback)

    realtimeBus.invalidate('orders')
    expect(ordersCallback).toHaveBeenCalledTimes(1)
    expect(kitchenCallback).not.toHaveBeenCalled()

    realtimeBus.invalidate('kitchen')
    expect(kitchenCallback).toHaveBeenCalledTimes(1)

    // Unregister
    unregOrders()
    unregKitchen()

    realtimeBus.invalidate('orders')
    expect(ordersCallback).toHaveBeenCalledTimes(1) // Still 1, not called again
  })

  it('maps ORDER_CREATED domain event to orders, tables, dashboard, notifications channels', () => {
    const ordersCb = vi.fn()
    const tablesCb = vi.fn()
    const dashboardCb = vi.fn()
    const notifCb = vi.fn()
    const kitchenCb = vi.fn()

    const unregOrders = realtimeBus.subscribe('orders', ordersCb)
    const unregTables = realtimeBus.subscribe('tables', tablesCb)
    const unregDash = realtimeBus.subscribe('dashboard', dashboardCb)
    const unregNotif = realtimeBus.subscribe('notifications', notifCb)
    const unregKitchen = realtimeBus.subscribe('kitchen', kitchenCb)

    const event: RealtimeDomainEvent = {
      id: 101,
      eventId: 'evt-1',
      type: 'ORDER_CREATED',
      title: 'Order Created',
      message: 'Table #1: Order ORD101 placed',
      data: { orderId: 'ORD101', tableNumber: 1 },
      createdAt: new Date().toISOString(),
    }

    realtimeBus.dispatchDomainEvent(event)

    expect(ordersCb).toHaveBeenCalledTimes(1)
    expect(tablesCb).toHaveBeenCalledTimes(1)
    expect(dashboardCb).toHaveBeenCalledTimes(1)
    expect(notifCb).toHaveBeenCalledTimes(1)
    expect(kitchenCb).not.toHaveBeenCalled()

    unregOrders()
    unregTables()
    unregDash()
    unregNotif()
    unregKitchen()
  })

  it('maps ORDER_STATUS_CHANGED to kitchen, orders, tables, dashboard, and notifications', () => {
    const kitchenCb = vi.fn()
    const ordersCb = vi.fn()

    const unregKitchen = realtimeBus.subscribe('kitchen', kitchenCb)
    const unregOrders = realtimeBus.subscribe('orders', ordersCb)

    const event: RealtimeDomainEvent = {
      id: 102,
      eventId: 'evt-2',
      type: 'ORDER_STATUS_CHANGED',
      title: 'Order Status Changed',
      message: 'Table #2: PREPARING -> READY',
      data: { orderId: 'ORD102', tableNumber: 2, from: 'PREPARING', to: 'READY' },
      createdAt: new Date().toISOString(),
    }

    realtimeBus.dispatchDomainEvent(event)

    expect(kitchenCb).toHaveBeenCalledTimes(1)
    expect(ordersCb).toHaveBeenCalledTimes(1)

    unregKitchen()
    unregOrders()
  })

  it('maps PAYMENT_SUCCESS to billing, orders, tables, dashboard, and notifications', () => {
    const billingCb = vi.fn()
    const tablesCb = vi.fn()

    const unregBilling = realtimeBus.subscribe('billing', billingCb)
    const unregTables = realtimeBus.subscribe('tables', tablesCb)

    const event: RealtimeDomainEvent = {
      id: 103,
      eventId: 'evt-3',
      type: 'PAYMENT_SUCCESS',
      title: 'Payment Confirmed',
      message: 'Order ORD102: ₹500.00 via UPI',
      data: { orderId: 'ORD102', amount: 500, method: 'UPI' },
      createdAt: new Date().toISOString(),
    }

    realtimeBus.dispatchDomainEvent(event)

    expect(billingCb).toHaveBeenCalledTimes(1)
    expect(tablesCb).toHaveBeenCalledTimes(1)

    unregBilling()
    unregTables()
  })
})
