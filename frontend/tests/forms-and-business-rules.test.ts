import { describe, it, expect } from 'vitest'
import {
  orderStatus,
  tableStatus,
  paymentMethodLabel,
  nextOrderActions,
  isTerminal,
  isActiveOrder,
} from '../src/utils/status'
import { formatINR, formatINRCompact, formatQty } from '../src/utils/currency'
import type { OrderStatus, TableStatus } from '../src/api/types'

describe('Domain Rules & Formatters', () => {
  it('correctly maps order statuses to human labels and tones', () => {
    const statuses: OrderStatus[] = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED']

    for (const s of statuses) {
      const visual = orderStatus(s)
      expect(visual.label).toBeTruthy()
      expect(['yellow', 'orange', 'green', 'warm', 'red', 'slate']).toContain(visual.tone)
    }
  })

  it('correctly identifies valid order lifecycle transitions', () => {
    expect(nextOrderActions('PENDING')).toEqual(['PREPARING', 'CANCELLED'])
    expect(nextOrderActions('PREPARING')).toEqual(['READY', 'CANCELLED'])
    expect(nextOrderActions('READY')).toEqual(['SERVED', 'CANCELLED'])
    expect(nextOrderActions('SERVED')).toEqual(['COMPLETED', 'CANCELLED'])
    expect(nextOrderActions('COMPLETED')).toEqual([])
    expect(nextOrderActions('CANCELLED')).toEqual([])
  })

  it('correctly marks terminal vs active order states', () => {
    expect(isTerminal('COMPLETED')).toBe(true)
    expect(isTerminal('CANCELLED')).toBe(true)
    expect(isTerminal('PENDING')).toBe(false)
    expect(isTerminal('PREPARING')).toBe(false)
    expect(isTerminal('READY')).toBe(false)
    expect(isTerminal('SERVED')).toBe(false)

    expect(isActiveOrder('PENDING')).toBe(true)
    expect(isActiveOrder('PREPARING')).toBe(true)
    expect(isActiveOrder('READY')).toBe(true)
    expect(isActiveOrder('SERVED')).toBe(true)
    expect(isActiveOrder('COMPLETED')).toBe(false)
    expect(isActiveOrder('CANCELLED')).toBe(false)
  })

  it('formats Indian Rupee (INR) accurately', () => {
    expect(formatINR(0)).toBe('₹0.00')
    expect(formatINR(1250)).toBe('₹1,250.00')
    expect(formatINR(499.5)).toBe('₹499.50')
    expect(formatINR(NaN)).toBe('₹0.00')

    // Compact format
    expect(formatINRCompact(500)).toBe('₹500')
    expect(formatINRCompact(4500)).toBe('₹4.5K')
    expect(formatINRCompact(150000)).toBe('₹1.50L')
    expect(formatINRCompact(25000000)).toBe('₹2.50Cr')

    expect(formatQty(12)).toBe('12')
    expect(formatQty(1500)).toBe('1,500')
  })

  it('formats payment method labels properly', () => {
    expect(paymentMethodLabel('UPI')).toBe('UPI')
    expect(paymentMethodLabel('CASH')).toBe('Cash')
    expect(paymentMethodLabel('CARD')).toBe('Card')
  })

  it('correctly maps table statuses', () => {
    const statuses: TableStatus[] = ['AVAILABLE', 'OCCUPIED', 'RESERVED']
    for (const s of statuses) {
      const visual = tableStatus(s)
      expect(visual.label).toBeTruthy()
      expect(['green', 'red', 'orange']).toContain(visual.tone)
    }
  })
})
