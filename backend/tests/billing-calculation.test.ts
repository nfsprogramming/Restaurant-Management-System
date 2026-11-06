import { describe, expect, it } from 'vitest';
import {
  DISCOUNT_FIXED_CENTS,
  GST_RATE_PERCENT,
  computeBill,
  computeBillFromCents,
  toBill,
} from '../src/services/billing-calculation.service.js';

/**
 * Pure billing-math tests (no database) — docs 07 "Billing" table is the
 * contract: subtotal = Σ snapshots, gst = subtotal × 0.05, discount = 0,
 * finalTotal = subtotal + gst − discount. Rounding = half-up to the paisa on
 * integer cents (§12: deterministic; equals Java's %.2f / legacy UI 2dp
 * display without floating-point drift).
 */
describe('billing calculation (pure)', () => {
  it('uses the exact Java constants: GST 5% exclusive, discount constant 0', () => {
    expect(GST_RATE_PERCENT).toBe(5);
    expect(DISCOUNT_FIXED_CENTS).toBe(0);
  });

  it('single item: 100.00 → gst 5.00 → final 105.00 (Main.java:409-412)', () => {
    expect(computeBill(['100.00'])).toEqual({
      subtotalCents: 10000,
      gstCents: 500,
      discountCents: 0,
      finalTotalCents: 10500,
    });
  });

  it('multiple items with stored subtotals: 2×100 + 49.99 → 249.99 + 12.50 = 262.49', () => {
    const bill = computeBill(['200.00', '49.99']);
    expect(bill.subtotalCents).toBe(24999);
    expect(bill.gstCents).toBe(1250); // 1249.95 → half-up 1250
    expect(bill.discountCents).toBe(0);
    expect(bill.finalTotalCents).toBe(26249);
  });

  it('half-up GST rounding on exact halves and tiny values (§55)', () => {
    expect(computeBillFromCents(1).gstCents).toBe(0); // 0.01 → 0.0005 → 0.00
    expect(computeBillFromCents(10).gstCents).toBe(1); // 0.10 → 0.005 → 0.01
    expect(computeBillFromCents(30).gstCents).toBe(2); // 0.30 → 0.015 → 0.02
    expect(computeBillFromCents(9999).gstCents).toBe(500); // 99.99 → 4.9995 → 5.00
    expect(computeBillFromCents(10010).gstCents).toBe(501); // 100.10 → 5.005 → 5.01
  });

  it('empty bill and the subtotal + gst − discount invariant', () => {
    expect(computeBill([])).toEqual({ subtotalCents: 0, gstCents: 0, discountCents: 0, finalTotalCents: 0 });
    for (const cents of [1, 99, 100, 4999, 10000, 99999999]) {
      const bill = computeBillFromCents(cents);
      expect(bill.discountCents).toBe(0);
      expect(bill.finalTotalCents).toBe(bill.subtotalCents + bill.gstCents - bill.discountCents);
    }
  });

  it('large totals stay exact in cents (999999.99 → gst 50000.00)', () => {
    const bill = computeBillFromCents(99999999);
    expect(bill.gstCents).toBe(5000000); // 4999999.95 → half-up 5000000
    expect(bill.finalTotalCents).toBe(104999999);
  });

  it('payment readiness: finalTotal == round(subtotal × 1.05) for every sample (Phase 9 amount)', () => {
    for (const cents of [1, 10, 30, 99, 100, 4999, 9999, 10010, 24999, 1234567, 99999999]) {
      const bill = computeBillFromCents(cents);
      expect(bill.finalTotalCents).toBe(Math.round((cents * 105) / 100));
    }
  });

  it('toBill returns the exact legacy 7-key Bill shape from order snapshots only', () => {
    const dto = toBill({
      orderId: 'ORD1001',
      tableNumber: 3,
      status: 'PENDING',
      items: [
        { foodItemId: 7, itemName: 'X', itemCategory: 'Mains', itemPrice: '100.00', quantity: 2, subtotal: '200.00' },
        { foodItemId: null, itemName: 'Y', itemCategory: 'Sides', itemPrice: '49.99', quantity: 1, subtotal: '49.99' },
      ],
    });

    expect(Object.keys(dto).sort()).toEqual([
      'discount',
      'finalTotal',
      'gst',
      'items',
      'orderId',
      'status',
      'subtotal',
    ]);
    expect(dto.subtotal).toBe(249.99);
    expect(dto.gst).toBe(12.5);
    expect(dto.discount).toBe(0);
    expect(dto.finalTotal).toBe(262.49);
    expect(dto.status).toBe('PENDING');
    expect(dto.items[0]).toEqual({
      foodItem: { id: 7, name: 'X', category: 'Mains', price: 100, available: true },
      quantity: 2,
      subtotal: 200,
    });
    expect(dto.items[1]!.foodItem.id).toBeNull(); // menu deleted after ordering (FK SetNull)
    expect(dto.items[1]!.subtotal).toBe(49.99);
  });
});
