import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * ATTENTION QUEUE READS (Novelty 10).
 *
 * Every query here returns OBSERVED state only. Nothing in this file
 * creates, mutates or infers a domain record — the Command Center is a
 * reader. Queries are aggregated server-side so the Command Center never has
 * to pull the order history into Node.js to work out a count.
 */

export interface ServedAwaitingPaymentRow {
  orderId: string;
  tableNumber: number;
  /** Sum of order-item subtotals ex-GST, in cents — integer money, never a float. */
  subtotalCents: number;
}

const toCents = (value: Prisma.Decimal | null | undefined): number =>
  value === null || value === undefined ? 0 : Math.round(Number(value) * 100);

/**
 * Orders that have been SERVED but carry no Payment row.
 *
 * In this data model `POST /orders/:orderId/pay` sets the order to COMPLETED in
 * the same transaction that writes the Payment row, so SERVED-without-payment
 * is a real, observable "bill presented, not yet settled" condition. It is a
 * billing fact, not an error — the report is deliberately read-only and never
 * marks anything overdue, because no due-time column exists.
 */
export async function listServedAwaitingPayment(limit: number): Promise<ServedAwaitingPaymentRow[]> {
  const orders = await prisma.order.findMany({
    where: { status: 'SERVED', payment: null },
    select: {
      orderId: true,
      tableNumber: true,
      items: { select: { subtotal: true } },
    },
    orderBy: { orderId: 'asc' },
    take: limit,
  });

  return orders.map((order) => ({
    orderId: order.orderId,
    tableNumber: order.tableNumber,
    subtotalCents: order.items.reduce((sum, item) => sum + toCents(item.subtotal), 0),
  }));
}

export interface KitchenBacklogRow {
  status: string;
  orders: number;
  items: number;
}

/**
 * Current kitchen pipeline, aggregated in SQL.
 *
 * Mirrors the Novelty 2 definition exactly (PENDING + PREPARING consume
 * kitchen capacity; READY/SERVED do not) but returns counts instead of rows so
 * the Command Center does not materialise every active order twice.
 */
export async function getKitchenBacklog(): Promise<KitchenBacklogRow[]> {
  return prisma.$queryRaw<KitchenBacklogRow[]>`
    SELECT
      o.status::text AS status,
      COUNT(DISTINCT o."orderId")::int AS orders,
      COALESCE(SUM(oi.quantity), 0)::int AS items
    FROM "Order" o
    JOIN "OrderItem" oi ON oi."orderId" = o."orderId"
    WHERE o.status IN ('PENDING', 'PREPARING')
    GROUP BY o.status
    ORDER BY o.status
  `;
}

export interface ActiveOrderRow {
  orderId: string;
  tableNumber: number;
  status: string;
  /** Sum of item quantities — the workload the order represents. */
  items: number;
  subtotalCents: number;
}

/**
 * Bounded active-order list for the Command Center overview.
 *
 * `take` is mandatory: the Command Center shows an operational overview, not
 * an order history, and an unbounded read would be a performance and privacy
 * problem rather than a feature.
 */
export async function listActiveOrdersBounded(limit: number): Promise<ActiveOrderRow[]> {
  const orders = await prisma.order.findMany({
    where: { status: { in: ['PENDING', 'PREPARING', 'READY', 'SERVED'] } },
    select: {
      orderId: true,
      tableNumber: true,
      status: true,
      items: { select: { quantity: true, subtotal: true } },
    },
    orderBy: { orderId: 'asc' },
    take: limit,
  });

  return orders.map((order) => ({
    orderId: order.orderId,
    tableNumber: order.tableNumber,
    status: order.status,
    items: order.items.reduce((sum, item) => sum + item.quantity, 0),
    subtotalCents: order.items.reduce((sum, item) => sum + toCents(item.subtotal), 0),
  }));
}

export interface TableFloorRow {
  tableNumber: number;
  capacity: number;
  status: string;
  activeOrders: number;
}

/**
 * Floor state with the active-order override applied in SQL.
 *
 * Novelty 4 established that an order row is stronger evidence than the status
 * column; this query makes that override a single round trip instead of an
 * N+1 walk over tables.
 */
export async function getTableFloor(): Promise<TableFloorRow[]> {
  return prisma.$queryRaw<TableFloorRow[]>`
    SELECT
      t."tableNumber",
      t.capacity,
      t.status::text AS status,
      COALESCE(active.count, 0)::int AS "activeOrders"
    FROM "RestaurantTable" t
    LEFT JOIN (
      SELECT "tableNumber", COUNT(*) AS count
      FROM "Order"
      WHERE status IN ('PENDING', 'PREPARING', 'READY', 'SERVED')
      GROUP BY "tableNumber"
    ) active ON active."tableNumber" = t."tableNumber"
    ORDER BY t."tableNumber"
  `;
}

export interface LatestEventRow {
  type: string;
  createdAt: Date;
  eventId: string;
  orderId: string | null;
  from: string | null;
  to: string | null;
  tableNumber: string | null;
}

/**
 * Recent domain events for the "what changed" feed.
 *
 * Reads the Phase 11 Notification event feed — the only time-stamped table in
 * this schema — and de-duplicates the per-recipient fan-out in SQL so the
 * Command Center shows one card per real event, not one per recipient row.
 */
export async function listRecentEvents(limit: number): Promise<LatestEventRow[]> {
  return prisma.$queryRaw<LatestEventRow[]>`
    SELECT
      n.type,
      MIN(n."createdAt") AS "createdAt",
      n."eventId",
      (n.data->>'orderId') AS "orderId",
      (n.data->>'from') AS "from",
      (n.data->>'to') AS "to",
      (n.data->>'tableNumber') AS "tableNumber"
    FROM "Notification" n
    WHERE n.type IN ('ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS', 'TABLE_STATUS_CHANGED')
    GROUP BY n."eventId", n.type, n.data
    ORDER BY "createdAt" DESC
    LIMIT ${limit}
  `;
}

export interface EventFreshnessRow {
  lastEventAt: Date | null;
  distinctOrdersLastHour: number;
}

export async function getEventFreshness(): Promise<EventFreshnessRow> {
  const rows = await prisma.$queryRaw<EventFreshnessRow[]>`
    SELECT
      (SELECT MAX("createdAt") FROM "Notification" WHERE type <> 'FLOW_ALERT') AS "lastEventAt",
      (
        SELECT COUNT(DISTINCT "eventId")::int
        FROM "Notification"
        WHERE type = 'ORDER_CREATED'
          AND "createdAt" >= NOW() - INTERVAL '60 minutes'
      ) AS "distinctOrdersLastHour"
  `;
  return rows[0] ?? { lastEventAt: null, distinctOrdersLastHour: 0 };
}