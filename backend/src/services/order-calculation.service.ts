import { centsToDecimalString, toCents } from '../utils/money.js';

/**
 * Central order money calculations (§40) — deterministic and pure.
 * Java: OrderItem subtotal = price × quantity at creation (Main.java:665);
 *       Order.total = Σ item subtotals (Main.java:643-648); GST/discount are
 *       NOT part of the order (they belong to billing — Phase 8).
 */
export interface PriceableLine {
  price: number | string | { toString(): string };
  quantity: number;
}

export interface PricedLine {
  priceCents: number;
  subtotalCents: number;
}

/** unitPrice resolved server-side from the menu; subtotal = price × quantity in exact cents. */
export function priceLine(line: PriceableLine): PricedLine {
  const priceCents = toCents(line.price);
  const subtotalCents = priceCents * line.quantity;
  if (!Number.isSafeInteger(subtotalCents)) throw new Error('Order line subtotal exceeds safe integer range');
  return { priceCents, subtotalCents };
}

/** Order subtotal/total = Σ line subtotals (no tax, no discount — Java parity). */
export function sumLineSubtotals(lines: PricedLine[]): number {
  return lines.reduce((sum, line) => sum + line.subtotalCents, 0);
}

/** Exact decimal string for storage (Decimal(10,2)). */
export function subtotalString(priced: PricedLine): string {
  return centsToDecimalString(priced.subtotalCents);
}
