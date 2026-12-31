import { centsToNumber, toCents } from '../utils/money.js';
import { projectOrderItems, type BillDto, type OrderRow } from '../models/dto.js';

/**
 * Bill math — exact Java + legacy formulas (docs 07 "Billing" table, identical
 * in Main.java BillingService:409-412 and api/src/routes.ts:118-137):
 *
 *   subtotal   = Σ item subtotals (order-time snapshots — Main.java:409)
 *   gst        = subtotal × 0.05 flat, EXCLUSIVE (Main.java:410,
 *                legacy routes.ts:121 `subtotal * 0.05`, PaymentService:742)
 *   discount   = 0 constant (Main.java:411 `double discount = 0;` — no
 *                discount mechanism exists anywhere in Java/docs)
 *   finalTotal = subtotal + gst − discount (Main.java:412)
 *
 * NO service charge / CGST / SGST / coupons / additional charges exist.
 * GST is computed on integer cents, rounded HALF-UP to the nearest paisa:
 * Java prints %.2f and the legacy UI formats to 2 decimals for display
 * (doc 07: "Rounding none — raw FP; UI formats") — cents math yields the
 * same displayed values deterministically, without float drift (§12, §50).
 *
 * Invariant proven by tests: finalTotal == round(subtotal × 1.05), i.e. the
 * exact amount the legacy pay endpoint charges (routes.ts:142) — Phase 9 can
 * bill finalTotal directly.
 */

/** Evidence: Main.java:410,742; legacy routes.ts:121; docs 07 billing table. */
export const GST_RATE_PERCENT = 5;
/** Evidence: Main.java:411 — discount is a hardcoded 0, not a mechanism. */
export const DISCOUNT_FIXED_CENTS = 0;

export interface BillBreakdown {
  subtotalCents: number;
  gstCents: number;
  discountCents: number;
  finalTotalCents: number;
}

/** Pure calculation — no HTTP/DB dependencies (§17), independently testable. */
export function computeBillFromCents(subtotalCents: number): BillBreakdown {
  const gstCents = Math.round((subtotalCents * GST_RATE_PERCENT) / 100);
  const discountCents = DISCOUNT_FIXED_CENTS;
  return {
    subtotalCents,
    gstCents,
    discountCents,
    finalTotalCents: subtotalCents + gstCents - discountCents,
  };
}

export function computeBill(
  subtotals: Array<number | string | { toString(): string }>,
): BillBreakdown {
  return computeBillFromCents(subtotals.reduce<number>((sum, value) => sum + toCents(value), 0));
}

/**
 * Order row → legacy Bill DTO {orderId, items, subtotal, gst, discount,
 * finalTotal, status} (frontend/src/api/types.ts Bill). Items and subtotal
 * come from the SAME Phase 6 snapshot projection as GET /orders — bills never
 * re-read current menu prices (§8) and never accept client input (§7).
 */
export function toBill(row: OrderRow): BillDto {
  const { items, totalCents } = projectOrderItems(row.items);
  const calc = computeBillFromCents(totalCents);
  return {
    orderId: row.orderId,
    items,
    subtotal: centsToNumber(calc.subtotalCents),
    gst: centsToNumber(calc.gstCents),
    discount: centsToNumber(calc.discountCents),
    finalTotal: centsToNumber(calc.finalTotalCents),
    status: row.status,
  };
}
