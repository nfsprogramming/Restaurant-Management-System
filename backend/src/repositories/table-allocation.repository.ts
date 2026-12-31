import { prisma } from '../config/database.js';
import type { TableRecord } from './table.repository.js';

/**
 * Table-allocation persistence (Novelty 4 — Smart Table Allocation).
 *
 * Two bounded reads, both index-backed, deliberately mirroring the existing
 * repositories rather than inventing a new query shape:
 *
 *  1. Tables   — the full inventory is bounded by design: a restaurant floor is
 *     a small table (the local stack seeds 10, the load fixture 50) and it is
 *     the PRIMARY KEY of the domain. Ordering by tableNumber matches the Java
 *     displayTables order and gives the engine a deterministic tiebreak.
 *  2. Orders   — only ACTIVE statuses are read, and only three scalar columns
 *     are selected (no items, no joins). `Order.status` is covered by
 *     @@index([status]) and `tableNumber` by @@index([tableNumber]), so this is
 *     an index scan, not a table scan. Active orders are what attach a party to
 *     a table right now (Order.tableNumber → RestaurantTable.tableNumber).
 *
 * Nothing is aggregated in Node.js beyond the row counts above: no order items,
 * no notifications and no full-table dumps are pulled to answer "which table
 * fits this party".
 */

/**
 * Statuses that still hold a table. Mirrors order-status.service.ts
 * (isActiveOrder semantics): COMPLETED and CANCELLED release the table.
 */
export const ACTIVE_ORDER_STATUSES = ['PENDING', 'PREPARING', 'READY', 'SERVED'] as const;
export type ActiveOrderStatus = (typeof ACTIVE_ORDER_STATUSES)[number];

export interface ActiveOrderRef {
  orderId: string;
  tableNumber: number;
  status: ActiveOrderStatus;
}

/** All tables, ordered by number (Java displayTables order). */
export function listAllTables(): Promise<TableRecord[]> {
  return prisma.restaurantTable.findMany({
    select: { tableNumber: true, capacity: true, status: true },
    orderBy: { tableNumber: 'asc' },
  });
}

/**
 * Orders currently holding a table, with the order's kitchen/service state.
 * Selecting only what the recommendation card shows keeps this a covering
 * index scan.
 */
export async function listActiveOrders(): Promise<ActiveOrderRef[]> {
  const rows = await prisma.order.findMany({
    where: { status: { in: [...ACTIVE_ORDER_STATUSES] } },
    select: { orderId: true, tableNumber: true, status: true },
  });
  // Prisma types the selected `status` as the full OrderStatus enum; the WHERE
  // clause above already restricts it to ACTIVE_ORDER_STATUSES, so the
  // narrowing is localised to this one cast rather than leaking the wider
  // union into the engine.
  return rows.map((row) => ({
    orderId: row.orderId,
    tableNumber: row.tableNumber,
    status: row.status as ActiveOrderStatus,
  }));
}