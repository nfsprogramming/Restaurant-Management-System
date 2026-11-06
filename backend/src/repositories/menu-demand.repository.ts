import { prisma } from '../config/database.js';

/**
 * Menu-demand persistence (Novelty 5).
 *
 * 1. ITEM AGGREGATION — one grouped query over MenuItem LEFT JOIN OrderItem
 *    LEFT JOIN Order. LEFT JOINs are deliberate: an item that has never sold
 *    must still appear (with zeros) so the UI can say "no recorded demand"
 *    instead of silently omitting it. The status split (net / completed /
 *    in-flight / cancelled) is pushed into SQL with FILTER clauses rather than
 *    aggregated in Node.
 *
 * 2. UNATTRIBUTED DEMAND — OrderItem.foodItemId is nullable (ON DELETE SET
 *    NULL), and OrderItem keeps an order-time itemName snapshot. Units whose
 *    menu row was deleted therefore belong to no MenuItem and would vanish from
 *    the aggregate above; they are counted separately so demand is never
 *    silently lost.
 *
 * 3. READINESS EVIDENCE — orders carry NO timestamps (schema has no createdAt;
 *    docs/novelty-2/01 documents this). The only time-stamped record is
 *    Notification. An order's event instant is recovered by taking
 *    min(createdAt) per distinct ORDER_CREATED eventId (the per-recipient
 *    fan-out shares one publish time). Event→order join survival is measured,
 *    not assumed, because load testing deletes orders while notifications have
 *    no foreign key to them.
 *
 *    Bucketing uses AT TIME ZONE 'UTC' explicitly: this application configures
 *    NO restaurant timezone (verified — there is no TZ/locale setting anywhere),
 *    so mixing UTC and local buckets would be a bug. The consequence is
 *    documented in 02-DEMAND-DEFINITION.md rather than hidden.
 */

export interface ItemDemandRow {
  id: number;
  name: string;
  category: string;
  priceCents: number;
  available: boolean;
  /** Units in orders that were not cancelled. */
  netUnits: number;
  completedUnits: number;
  /** PENDING + PREPARING + READY + SERVED — ordered but not yet settled. */
  inFlightUnits: number;
  cancelledUnits: number;
  /** Distinct non-cancelled orders containing this item. */
  ordersWithItem: number;
  /** Σ subtotal over non-cancelled orders, EX-GST (see 02-DEMAND-DEFINITION). */
  revenueExGstCents: number;
}

interface RawItemRow {
  id: number;
  name: string;
  category: string;
  price: unknown;
  available: boolean;
  net_units: number | bigint;
  completed_units: number | bigint;
  in_flight_units: number | bigint;
  cancelled_units: number | bigint;
  orders_with_item: number | bigint;
  revenue_ex_gst: unknown;
}

/**
 * Per-item demand split by order outcome. Monetary values are handled as
 * NUMERIC in SQL and converted to integer cents here so no float ever touches
 * money (mirrors utils/money.ts discipline used by billing).
 */
export async function listItemDemand(): Promise<ItemDemandRow[]> {
  const rows = await prisma.$queryRaw<RawItemRow[]>`
    SELECT
      m.id,
      m.name,
      m.category,
      m.price,
      m.available,
      COALESCE(SUM(oi.quantity) FILTER (WHERE o.status <> 'CANCELLED'), 0) AS net_units,
      COALESCE(SUM(oi.quantity) FILTER (WHERE o.status = 'COMPLETED'), 0) AS completed_units,
      COALESCE(SUM(oi.quantity) FILTER (
        WHERE o.status IN ('PENDING','PREPARING','READY','SERVED')), 0) AS in_flight_units,
      COALESCE(SUM(oi.quantity) FILTER (WHERE o.status = 'CANCELLED'), 0) AS cancelled_units,
      COUNT(DISTINCT oi."orderId") FILTER (WHERE o.status <> 'CANCELLED') AS orders_with_item,
      COALESCE(SUM(oi.subtotal) FILTER (WHERE o.status <> 'CANCELLED'), 0) AS revenue_ex_gst
    FROM "MenuItem" m
    LEFT JOIN "OrderItem" oi ON oi."foodItemId" = m.id
    LEFT JOIN "Order" o ON o."orderId" = oi."orderId"
    GROUP BY m.id, m.name, m.category, m.price, m.available
    ORDER BY net_units DESC, m.id ASC
  `;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    priceCents: Number(row.price) * 100,
    available: row.available,
    netUnits: Number(row.net_units),
    completedUnits: Number(row.completed_units),
    inFlightUnits: Number(row.in_flight_units),
    cancelledUnits: Number(row.cancelled_units),
    ordersWithItem: Number(row.orders_with_item),
    revenueExGstCents: Math.round(Number(row.revenue_ex_gst) * 100),
  }));
}

export interface UnattributedDemand {
  itemName: string;
  units: number;
}

/**
 * Units whose menu row no longer exists (foodItemId IS NULL). Reported, never
 * merged into a surviving item, because the snapshot name is not proof that the
 * current menu entry with that name is the same product.
 */
export async function listUnattributedDemand(): Promise<UnattributedDemand[]> {
  const rows = await prisma.$queryRaw<{ item_name: string; units: number | bigint }[]>`
    SELECT oi."itemName" AS item_name, COALESCE(SUM(oi.quantity), 0) AS units
    FROM "OrderItem" oi
    WHERE oi."foodItemId" IS NULL
    GROUP BY oi."itemName"
    ORDER BY units DESC, item_name ASC
  `;
  return rows.map((row) => ({ itemName: row.item_name, units: Number(row.units) }));
}

export interface ReadinessEvidence {
  /** Distinct ORDER_CREATED events carrying an orderId. */
  events: number;
  /** Events whose order still exists (join survival rate). */
  eventsJoiningLiveOrder: number;
  /** Events whose order was deleted since publication (orphans). */
  eventsOrphaned: number;
  /** Distinct calendar days (UTC) containing at least one order event. */
  distinctDays: number;
  /** First→last event span in days (fractional). */
  spanDays: number;
  /** Distinct events grouped by food item — the per-item sample size. */
  maxEventsForSingleItem: number;
  earliestEventAt: Date | null;
  latestEventAt: Date | null;
}

/**
 * Measures how much genuine history exists. Everything downstream (trend,
 * peak-period, day-of-week, forecast) is gated on THESE NUMBERS — never on
 * assumption.
 */
export async function getReadinessEvidence(): Promise<ReadinessEvidence> {
  const [events, perItem] = await Promise.all([
    prisma.$queryRaw<
      {
        events: number | bigint;
        joins: number | bigint;
        distinct_days: number | bigint;
        span_days: number | null;
        earliest: Date | null;
        latest: Date | null;
      }[]
    >`
      WITH ev AS (
        SELECT "eventId", data->>'orderId' AS oid, min("createdAt") AS created
        FROM "Notification"
        WHERE type = 'ORDER_CREATED' AND data->>'orderId' IS NOT NULL
        GROUP BY "eventId", data->>'orderId'
      )
      SELECT
        COUNT(*) AS events,
        COUNT(*) FILTER (WHERE o."orderId" IS NOT NULL) AS joins,
        COUNT(DISTINCT date_trunc('day', ev.created AT TIME ZONE 'UTC')) AS distinct_days,
        EXTRACT(EPOCH FROM (MAX(ev.created) - MIN(ev.created))) / 86400.0 AS span_days,
        MIN(ev.created) AS earliest,
        MAX(ev.created) AS latest
      FROM ev
      LEFT JOIN "Order" o ON o."orderId" = ev.oid
    `,
    // Per-item sample size: how many distinct order events carried this item.
    prisma.$queryRaw<{ food_item_id: number | null; events: number | bigint }[]>`
      SELECT oi."foodItemId" AS food_item_id, COUNT(DISTINCT oi."orderId") AS events
      FROM "OrderItem" oi
      GROUP BY oi."foodItemId"
      ORDER BY events DESC
      LIMIT 1
    `,
  ]);

  const row = events[0];
  return {
    events: Number(row?.events ?? 0),
    eventsJoiningLiveOrder: Number(row?.joins ?? 0),
    eventsOrphaned: Number(row?.events ?? 0) - Number(row?.joins ?? 0),
    distinctDays: Number(row?.distinct_days ?? 0),
    spanDays: row?.span_days === null || row?.span_days === undefined ? 0 : Number(row.span_days),
    maxEventsForSingleItem: Number(perItem[0]?.events ?? 0),
    earliestEventAt: row?.earliest ?? null,
    latestEventAt: row?.latest ?? null,
  };
}

export interface HourBucket {
  /** UTC hour 0–23. */
  hourUtc: number;
  units: number;
}

/**
 * Units by UTC hour of the order event. Only meaningful once ≥ MIN_DISTINCT_DAYS
 * of history exists — with a single day every unit lands in one bucket and the
 * "shape" is an artefact of when the load test ran.
 */
export async function listDemandByHourUtc(): Promise<HourBucket[]> {
  const rows = await prisma.$queryRaw<{ hour_utc: number; units: number | bigint }[]>`
    WITH ev AS (
      SELECT "eventId", data->>'orderId' AS oid, min("createdAt") AS created
      FROM "Notification"
      WHERE type = 'ORDER_CREATED' AND data->>'orderId' IS NOT NULL
      GROUP BY "eventId", data->>'orderId'
    )
    SELECT
      EXTRACT(HOUR FROM ev.created AT TIME ZONE 'UTC')::int AS hour_utc,
      COALESCE(SUM(oi.quantity), 0) AS units
    FROM ev
    JOIN "Order" o ON o."orderId" = ev.oid AND o.status <> 'CANCELLED'
    JOIN "OrderItem" oi ON oi."orderId" = o."orderId"
    GROUP BY 1
    ORDER BY 1
  `;
  return rows.map((row) => ({ hourUtc: Number(row.hour_utc), units: Number(row.units) }));
}

export interface DayOfWeekBucket {
  /** 0 = Monday … 6 = Sunday (ISO ordering). */
  dayOfWeek: number;
  units: number;
}

/** Units by ISO day-of-week in UTC. Requires ≥2 full weeks to be meaningful. */
export async function listDemandByDayOfWeek(): Promise<DayOfWeekBucket[]> {
  const rows = await prisma.$queryRaw<{ dow: number; units: number | bigint }[]>`
    WITH ev AS (
      SELECT "eventId", data->>'orderId' AS oid, min("createdAt") AS created
      FROM "Notification"
      WHERE type = 'ORDER_CREATED' AND data->>'orderId' IS NOT NULL
      GROUP BY "eventId", data->>'orderId'
    )
    SELECT
      EXTRACT(ISODOW FROM ev.created AT TIME ZONE 'UTC')::int - 1 AS dow,
      COALESCE(SUM(oi.quantity), 0) AS units
    FROM ev
    JOIN "Order" o ON o."orderId" = ev.oid AND o.status <> 'CANCELLED'
    JOIN "OrderItem" oi ON oi."orderId" = o."orderId"
    GROUP BY 1
    ORDER BY 1
  `;
  return rows.map((row) => ({ dayOfWeek: Number(row.dow), units: Number(row.units) }));
}