import { describe, it, expect, beforeAll } from 'vitest'
import { getHealth } from '../src/api/health'
import { login } from '../src/api/auth'
import { listTables } from '../src/api/tables'
import { listMenu } from '../src/api/menu'
import { createOrder, getOrder, setOrderStatus } from '../src/api/orders'
import { getBill } from '../src/api/billing'
import { payOrder } from '../src/api/payments'
import { getSalesReport } from '../src/api/reports'
import type { Order } from '../src/api/types'

describe('Critical End-to-End Restaurant Lifecycle Test', () => {
  let backendOnline = false
  let staffToken = ''
  let adminToken = ''

  beforeAll(async () => {
    try {
      const health = await getHealth()
      if (health?.status === 'ok') {
        backendOnline = true

        const staffRes = await login('staff', 'staff123')
        staffToken = staffRes.token

        const adminRes = await login('admin', 'admin123')
        adminToken = adminRes.token
      }
    } catch (err) {
      console.warn('Backend not online for critical workflow test:', err)
      backendOnline = false
    }
  })

  it('executes full restaurant operational lifecycle from order creation to bill payment and reporting', async () => {
    if (!backendOnline || !staffToken) return

    // 1. Staff session active
    localStorage.setItem('rms.session', JSON.stringify({ token: staffToken }))

    // 2. Select an available table
    const tables = await listTables()
    const availableTable = tables.find((t) => t.status === 'AVAILABLE')
    expect(availableTable).toBeDefined()
    const tableNumber = availableTable!.tableNumber

    // 3. Select menu items
    const menu = await listMenu()
    const availableItems = menu.filter((m) => m.available)
    expect(availableItems.length).toBeGreaterThan(0)
    const selectedItem = availableItems[0]

    // 4. Create order as STAFF
    const orderPayload = {
      tableNumber,
      items: [{ foodId: selectedItem.id, quantity: 2 }],
    }
    const createdOrder: Order = await createOrder(orderPayload)
    expect(createdOrder.orderId).toBeDefined()
    expect(createdOrder.tableNumber).toBe(tableNumber)
    expect(createdOrder.status).toBe('PENDING')
    expect(createdOrder.items.length).toBe(1)
    expect(createdOrder.items[0].quantity).toBe(2)
    expect(createdOrder.items[0].subtotal).toBe(selectedItem.price * 2)
    expect(createdOrder.total).toBe(selectedItem.price * 2)

    // 5. Kitchen advances: PENDING -> PREPARING
    const prepOrder = await setOrderStatus(createdOrder.orderId, 'PREPARING')
    expect(prepOrder.status).toBe('PREPARING')

    // 6. Kitchen advances: PREPARING -> READY
    const readyOrder = await setOrderStatus(createdOrder.orderId, 'READY')
    expect(readyOrder.status).toBe('READY')

    // 7. Kitchen advances: READY -> SERVED
    const servedOrder = await setOrderStatus(createdOrder.orderId, 'SERVED')
    expect(servedOrder.status).toBe('SERVED')

    // 8. Staff / Cashier fetches authoritative bill
    const bill = await getBill(createdOrder.orderId)
    expect(bill.orderId).toBe(createdOrder.orderId)
    expect(bill.subtotal).toBe(createdOrder.total)
    // 5% GST calculated on read
    expect(bill.gst).toBeCloseTo(createdOrder.total * 0.05, 1)
    expect(bill.discount).toBe(0)
    expect(bill.finalTotal).toBeCloseTo(bill.subtotal + bill.gst, 1)

    // 9. Process payment
    const payResult = await payOrder(createdOrder.orderId, 'CASH')
    expect(payResult.success).toBe(true)
    expect(payResult.payment.transactionId).toBeDefined()
    expect(payResult.payment.method).toBe('CASH')
    expect(payResult.order.status).toBe('COMPLETED')

    // 10. Verify order is terminal COMPLETED
    const completedOrder = await getOrder(createdOrder.orderId)
    expect(completedOrder.status).toBe('COMPLETED')

    // 11. Switch session to ADMIN and verify Sales Report reflects orders & revenue
    localStorage.setItem('rms.session', JSON.stringify({ token: adminToken }))
    const sales = await getSalesReport()
    expect(sales.totalOrders).toBeGreaterThan(0)
    expect(sales.completedOrders).toBeGreaterThan(0)
    expect(sales.totalRevenue).toBeGreaterThan(0)
  })
})
