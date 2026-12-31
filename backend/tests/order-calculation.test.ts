import { describe, expect, it } from 'vitest';
import { priceLine, sumLineSubtotals, subtotalString } from '../src/services/order-calculation.service.js';
import { assertTransition, isTerminal, nextStatuses } from '../src/services/order-status.service.js';
import { centsToDecimalString, centsToNumber, toCents } from '../src/utils/money.js';

/**
 * Pure calculation/lifecycle tests — no database required (§56, §17).
 * Values are verified against Java's math:
 *   OrderItem.subtotal = price × quantity (Main.java:665)
 *   Order.total = Σ subtotals, no tax/discount (Main.java:643-648, docs 07)
 */
describe('money utils (integer cents — no float drift)', () => {
  it('converts decimals, plain integers and numeric strings exactly', () => {
    expect(toCents(49.99)).toBe(4999);
    expect(toCents(100)).toBe(10000);
    expect(toCents('49.99')).toBe(4999);
    expect(toCents('100')).toBe(10000);
    expect(toCents('0.1')).toBe(10);
    expect(toCents({ toString: () => '12.5' })).toBe(1250);
  });

  it('never produces float artifacts (0.1 × 3 case)', () => {
    expect(centsToNumber(toCents('0.10') * 3)).toBe(0.3);
    expect(centsToDecimalString(toCents('0.10') * 3)).toBe('0.30');
  });

  it('round-trips through decimal strings', () => {
    expect(centsToDecimalString(14997)).toBe('149.97');
    expect(centsToDecimalString(499900)).toBe('4999.00');
    expect(centsToNumber(14997)).toBe(149.97);
    expect(toCents(centsToDecimalString(999890001))).toBe(999890001);
  });

  it('rejects values that are not money', () => {
    expect(() => toCents('abc')).toThrow();
    expect(() => toCents(-5)).toThrow();
  });
});

describe('order calculation service', () => {
  it('computes item subtotals as Java does (price × qty)', () => {
    expect(priceLine({ price: 100, quantity: 1 })).toEqual({ priceCents: 10000, subtotalCents: 10000 });
    expect(priceLine({ price: '49.99', quantity: 3 })).toEqual({ priceCents: 4999, subtotalCents: 14997 });
    expect(priceLine({ price: { toString: () => '12.50' }, quantity: 2 })).toEqual({ priceCents: 1250, subtotalCents: 2500 });
  });

  it('handles zero-value prices and large quantities within Decimal(10,2)', () => {
    expect(priceLine({ price: 0, quantity: 5 })).toEqual({ priceCents: 0, subtotalCents: 0 });
    expect(priceLine({ price: '99999.99', quantity: 999 })).toEqual({ priceCents: 9999999, subtotalCents: 9989999001 });
  });

  it('sums line subtotals into the order total (no GST, no discount)', () => {
    const lines = [
      priceLine({ price: '100.00', quantity: 2 }),
      priceLine({ price: '49.99', quantity: 1 }),
      priceLine({ price: '0.10', quantity: 3 }),
    ];
    const totalCents = sumLineSubtotals(lines);
    expect(totalCents).toBe(20000 + 4999 + 30);
    expect(centsToNumber(totalCents)).toBe(250.29);
    expect(subtotalString(lines[1]!)).toBe('49.99');
    expect(subtotalString(lines[2]!)).toBe('0.30');
  });
});

describe('order status lifecycle (docs 07/15 state machine)', () => {
  it('walks only the documented chain', () => {
    expect(nextStatuses('PENDING')).toEqual(['PREPARING', 'CANCELLED']);
    expect(nextStatuses('PREPARING')).toEqual(['READY', 'CANCELLED']);
    expect(nextStatuses('READY')).toEqual(['SERVED', 'CANCELLED']);
    expect(nextStatuses('SERVED')).toEqual(['COMPLETED', 'CANCELLED']);
    expect(nextStatuses('COMPLETED')).toEqual([]);
    expect(nextStatuses('CANCELLED')).toEqual([]);
  });

  it('accepts valid transitions and same-status no-ops, rejects everything else', () => {
    expect(() => assertTransition('PENDING', 'PREPARING')).not.toThrow();
    expect(() => assertTransition('SERVED', 'COMPLETED')).not.toThrow();
    expect(() => assertTransition('PENDING', 'CANCELLED')).not.toThrow();
    expect(() => assertTransition('PENDING', 'PENDING')).not.toThrow();
    expect(() => assertTransition('COMPLETED', 'COMPLETED')).not.toThrow();

    expect(() => assertTransition('PENDING', 'READY')).toThrowError(/from PENDING to READY/);
    expect(() => assertTransition('PENDING', 'COMPLETED')).toThrow();
    expect(() => assertTransition('SERVED', 'PREPARING')).toThrow();
    expect(() => assertTransition('COMPLETED', 'CANCELLED')).toThrow();
    expect(() => assertTransition('CANCELLED', 'PENDING')).toThrow();
  });

  it('classifies terminal states exactly like the docs/frontend', () => {
    expect(isTerminal('COMPLETED')).toBe(true);
    expect(isTerminal('CANCELLED')).toBe(true);
    expect(isTerminal('PENDING')).toBe(false);
    expect(isTerminal('SERVED')).toBe(false);
  });
});
