import { prisma } from '../config/database.js';

/**
 * Supply-chain integrity checks (Novelty 6).
 *
 * There is NO inventory subsystem (docs/novelty-6/01: verified across the
 * Prisma schema, all migrations, the Java legacy source and the live database).
 * This repository therefore issues ZERO inventory queries — which is the point,
 * not an omission.
 *
 * What it DOES do is check the integrity of the demand-side data that the
 * (absent) supply layer would eventually depend on. A future recipe/inventory
 * feature would join MenuItem ← OrderItem ← Order; if those rows are already
 * inconsistent, the derived numbers would be wrong for reasons unrelated to
 * inventory. Finding such problems now is real, actionable work that does not
 * require inventing any inventory data.
 *
 * Every check is READ-ONLY. Nothing is repaired — correcting operational records
 * is a human decision (specification: "Do not silently modify production
 * records").
 */

export interface IntegrityFinding {
  check: string;
  /** What was looked for, in plain words. */
  description: string;
  count: number;
  severity: 'OK' | 'WARNING';
  /** Example offenders, when any — never more than a handful. */
  examples: string[];
}

interface CountRow {
  count: number | bigint;
}

/**
 * Runs every integrity check concurrently. Each is a single aggregate query, so
 * the whole set costs a handful of index lookups on small tables.
 */
export async function getIntegrityFindings(): Promise<IntegrityFinding[]> {
  const [
    orphanItemLinks,
    ordersWithoutTable,
    ordersWithoutItems,
    nonPositiveQuantities,
    invalidPrices,
    negativeSubtotals,
    paidOrdersWithoutPayment,
  ] = await Promise.all([
    // OrderItem rows whose menu row was deleted (foodItemId IS NULL). Demand
    // for these cannot be attributed to any current menu item.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "OrderItem" WHERE "foodItemId" IS NULL
    `,
    // Orders pointing at a table number with no RestaurantTable row.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "Order" o
      WHERE NOT EXISTS (SELECT 1 FROM "RestaurantTable" t WHERE t."tableNumber" = o."tableNumber")
    `,
    // Orders with no order items at all.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "Order" o
      WHERE NOT EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o."orderId")
    `,
    // Quantity must be a positive integer: a zero/negative line is not demand.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "OrderItem" WHERE quantity <= 0
    `,
    // Menu price must be finite and non-negative (validator enforces it on
    // write; this catches rows that predate the constraint or bypassed it).
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "MenuItem" WHERE price < 0
    `,
    // subtotal should equal quantity * itemPrice for every line.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "OrderItem"
      WHERE subtotal <> (quantity * "itemPrice")
    `,
    // A COMPLETED order must have a Payment row: it was settled.
    prisma.$queryRaw<CountRow[]>`
      SELECT COUNT(*) AS count FROM "Order" o
      WHERE o.status = 'COMPLETED'
        AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."orderId" = o."orderId")
    `,
  ]);

  const n = (rows: CountRow[]): number => Number(rows[0]?.count ?? 0);

  return [
    {
      check: 'order_item_without_menu_link',
      description: 'Order lines whose menu item was deleted, so their demand cannot be attributed',
      count: n(orphanItemLinks),
      severity: n(orphanItemLinks) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'order_without_table',
      description: 'Orders referencing a table number that does not exist',
      count: n(ordersWithoutTable),
      severity: n(ordersWithoutTable) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'order_without_items',
      description: 'Orders carrying no order lines',
      count: n(ordersWithoutItems),
      severity: n(ordersWithoutItems) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'non_positive_quantity',
      description: 'Order lines with quantity <= 0, which cannot represent demand',
      count: n(nonPositiveQuantities),
      severity: n(nonPositiveQuantities) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'negative_menu_price',
      description: 'Menu items priced below zero',
      count: n(invalidPrices),
      severity: n(invalidPrices) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'subtotal_mismatch',
      description: 'Order lines where subtotal <> quantity x item price',
      count: n(negativeSubtotals),
      severity: n(negativeSubtotals) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
    {
      check: 'completed_order_without_payment',
      description: 'Completed orders with no payment record',
      count: n(paidOrdersWithoutPayment),
      severity: n(paidOrdersWithoutPayment) > 0 ? 'WARNING' : 'OK',
      examples: [],
    },
  ];
}