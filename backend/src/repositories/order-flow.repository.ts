import { prisma } from '../config/database.js';
import type { OrderStatus } from '../generated/prisma/client.js';

/**
 * Order-flow persistence (Novelty 3 — order flow intelligence).
 *
 * The Order/OrderItem tables carry NO timestamps (Phase-2 faithfulness rule —
 * see docs/novelty-3/01-ORDER-FLOW-AUDIT.md). The ONLY semantically correct
 * lifecycle timestamps in this system are the Phase-11 domain events persisted
 * in Notification:
 *
 *   ORDER_CREATED          → the creation instant (published post-commit)
 *   ORDER_STATUS_CHANGED   → from/to transition instants (PENDING→PREPARING,
 *                            →READY, →SERVED, →COMPLETED, →CANCELLED)
 *   PAYMENT_SUCCESS        → the settlement instant (payment is its own path
 *                            and does NOT emit ORDER_STATUS_CHANGED)
 *
 * Nothing is inferred from updatedAt (the column does not even exist) and no
 * timestamp is ever reconstructed. Missing events stay missing:
 * NOT_AVAILABLE, never zero.
 *
 * Query shape: per-order lifecycle for a bounded set of orderIds, covered by
 * the functional index (data->>'orderId', createdAt) —
 * migration 20261003080000_order_flow_event_index.
 */

export type FlowEventType = 'ORDER_CREATED' | 'ORDER_STATUS_CHANGED' | 'PAYMENT_SUCCESS';

export interface LifecycleEventRow {
  orderId: string;
  type: FlowEventType;
  from: string | null;
  to: string | null;
  createdAt: Date;
}

/** Distinct events for the given orders (eventId dedups the per-recipient fan-out). */
export async function listLifecycleEvents(orderIds: string[]): Promise<LifecycleEventRow[]> {
  if (orderIds.length === 0) return [];
  const rows = await prisma.$queryRaw<LifecycleEventRow[]>`
    SELECT DISTINCT ON ("eventId")
      data->>'orderId' AS "orderId",
      type,
      data->>'from' AS "from",
      data->>'to' AS "to",
      "createdAt"
    FROM "Notification"
    WHERE type IN ('ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS')
      AND data->>'orderId' = ANY(${orderIds}::text[])
    ORDER BY "eventId", "createdAt" ASC
  `;
  return rows;
}

export interface ActiveOrderRow {
  orderId: string;
  tableNumber: number;
  status: OrderStatus;
}

/** All non-terminal orders (the flow board's live population — same set the kitchen board shows). */
export function listActiveOrders(): Promise<ActiveOrderRow[]> {
  return prisma.order.findMany({
    where: { status: { in: ['PENDING', 'PREPARING', 'READY', 'SERVED'] } },
    select: { orderId: true, tableNumber: true, status: true },
    orderBy: { orderId: 'asc' },
  });
}

export function findOrderStatus(orderId: string): Promise<{ orderId: string; tableNumber: number; status: OrderStatus } | null> {
  return prisma.order.findUnique({
    where: { orderId },
    select: { orderId: true, tableNumber: true, status: true },
  });
}

export interface StageStatsRow {
  stage: 'queue' | 'preparation' | 'serving' | 'settlement';
  samples: bigint | number;
  invalid_sequences: bigint | number;
  median_seconds: number | null;
  p75_seconds: number | null;
  p90_seconds: number | null;
}

export interface HistoryQualityRow {
  orders_with_events: bigint | number;
  orders_terminal: bigint | number;
  chains_created_prepared: bigint | number;
  chains_created_prepared_ready: bigint | number;
  chains_full: bigint | number;
  invalid_sequence_orders: bigint | number;
  duplicate_transition_orders: bigint | number;
}

interface RawStats {
  stats: StageStatsRow[];
  quality: HistoryQualityRow;
  distribution: { stage: string; count: bigint | number }[];
}

/**
 * Historical stage statistics — ONE server-side aggregation over the event
 * feed (percentile_cont per stage), never a Node-side load of the history
 * (docs/novelty-3/03-DATABASE-PERFORMANCE.md). Invalid orderings are COUNTED
 * (data-quality report) and their orders excluded per stage, never silently
 * repaired. The bottleneck distribution denominator (completed orders with at
 * least one valid duration) is computed in the same pass.
 */
export async function getHistoricalStageStats(): Promise<RawStats> {
  const statsPromise = prisma.$queryRaw<StageStatsRow[]>`
    WITH ev AS (
      SELECT DISTINCT ON ("eventId")
        data->>'orderId' AS oid, type, data->>'from' AS f, data->>'to' AS t, "createdAt"
      FROM "Notification"
      WHERE type IN ('ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS')
    ),
    per_order AS (
      SELECT oid,
        min("createdAt") FILTER (WHERE type = 'ORDER_CREATED') AS created_at,
        min("createdAt") FILTER (WHERE f = 'PENDING' AND t = 'PREPARING') AS prep_at,
        min("createdAt") FILTER (WHERE t = 'READY') AS ready_at,
        min("createdAt") FILTER (WHERE t = 'SERVED') AS served_at,
        min("createdAt") FILTER (WHERE t = 'COMPLETED') AS completed_at,
        min("createdAt") FILTER (WHERE type = 'PAYMENT_SUCCESS') AS paid_at
      FROM ev GROUP BY oid
    ),
    valid AS (
      SELECT *,
        (created_at IS NULL OR prep_at IS NULL OR prep_at >= created_at)
        AND (prep_at IS NULL OR ready_at IS NULL OR ready_at >= prep_at)
        AND (ready_at IS NULL OR served_at IS NULL OR served_at >= ready_at)
        AND (served_at IS NULL OR paid_at IS NULL OR paid_at >= served_at) AS ordered_ok
      FROM per_order
    )
    SELECT * FROM (
      SELECT 'queue' AS stage,
        count(*) FILTER (WHERE ordered_ok AND created_at IS NOT NULL AND prep_at IS NOT NULL) AS samples,
        count(*) FILTER (WHERE NOT ordered_ok AND created_at IS NOT NULL AND prep_at IS NOT NULL) AS invalid_sequences,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (prep_at - created_at))) FILTER (WHERE ordered_ok AND created_at IS NOT NULL AND prep_at IS NOT NULL) AS median_seconds,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (prep_at - created_at))) FILTER (WHERE ordered_ok AND created_at IS NOT NULL AND prep_at IS NOT NULL) AS p75_seconds,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (prep_at - created_at))) FILTER (WHERE ordered_ok AND created_at IS NOT NULL AND prep_at IS NOT NULL) AS p90_seconds
      FROM valid
      UNION ALL
      SELECT 'preparation',
        count(*) FILTER (WHERE ordered_ok AND prep_at IS NOT NULL AND ready_at IS NOT NULL),
        count(*) FILTER (WHERE NOT ordered_ok AND prep_at IS NOT NULL AND ready_at IS NOT NULL),
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (ready_at - prep_at))) FILTER (WHERE ordered_ok AND prep_at IS NOT NULL AND ready_at IS NOT NULL),
        percentile_cont(0.75) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (ready_at - prep_at))) FILTER (WHERE ordered_ok AND prep_at IS NOT NULL AND ready_at IS NOT NULL),
        percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (ready_at - prep_at))) FILTER (WHERE ordered_ok AND prep_at IS NOT NULL AND ready_at IS NOT NULL)
      FROM valid
      UNION ALL
      SELECT 'serving',
        count(*) FILTER (WHERE ordered_ok AND ready_at IS NOT NULL AND served_at IS NOT NULL),
        count(*) FILTER (WHERE NOT ordered_ok AND ready_at IS NOT NULL AND served_at IS NOT NULL),
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (served_at - ready_at))) FILTER (WHERE ordered_ok AND ready_at IS NOT NULL AND served_at IS NOT NULL),
        percentile_cont(0.75) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (served_at - ready_at))) FILTER (WHERE ordered_ok AND ready_at IS NOT NULL AND served_at IS NOT NULL),
        percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (served_at - ready_at))) FILTER (WHERE ordered_ok AND ready_at IS NOT NULL AND served_at IS NOT NULL)
      FROM valid
      UNION ALL
      SELECT 'settlement',
        count(*) FILTER (WHERE ordered_ok AND served_at IS NOT NULL AND paid_at IS NOT NULL),
        count(*) FILTER (WHERE NOT ordered_ok AND served_at IS NOT NULL AND paid_at IS NOT NULL),
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (paid_at - served_at))) FILTER (WHERE ordered_ok AND served_at IS NOT NULL AND paid_at IS NOT NULL),
        percentile_cont(0.75) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (paid_at - served_at))) FILTER (WHERE ordered_ok AND served_at IS NOT NULL AND paid_at IS NOT NULL),
        percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (paid_at - served_at))) FILTER (WHERE ordered_ok AND served_at IS NOT NULL AND paid_at IS NOT NULL)
      FROM valid
    ) per_stage
  `;

  const duplicatesPromise = prisma.$queryRaw<{ duplicate_transition_orders: bigint | number }[]>`
    WITH ev AS (
      SELECT DISTINCT "eventId", data->>'orderId' AS oid, type,
             COALESCE(data->>'from', '') AS f, COALESCE(data->>'to', '') AS t
      FROM "Notification"
      WHERE type = 'ORDER_STATUS_CHANGED'
    ),
    transitions AS (
      SELECT oid, type, f, t, count(*) AS c FROM ev GROUP BY oid, type, f, t HAVING count(*) > 1
    )
    SELECT count(DISTINCT oid) AS duplicate_transition_orders FROM transitions
  `;

  const qualityPromise = prisma.$queryRaw<HistoryQualityRow[]>`
    WITH ev AS (
      SELECT DISTINCT ON ("eventId")
        data->>'orderId' AS oid, type, data->>'from' AS f, data->>'to' AS t, "createdAt"
      FROM "Notification"
      WHERE type IN ('ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS')
    ),
    per_order AS (
      SELECT oid,
        min("createdAt") FILTER (WHERE type = 'ORDER_CREATED') AS created_at,
        min("createdAt") FILTER (WHERE f = 'PENDING' AND t = 'PREPARING') AS prep_at,
        min("createdAt") FILTER (WHERE t = 'READY') AS ready_at,
        min("createdAt") FILTER (WHERE t = 'SERVED') AS served_at,
        min("createdAt") FILTER (WHERE t = 'COMPLETED') AS completed_at,
        min("createdAt") FILTER (WHERE type = 'PAYMENT_SUCCESS') AS paid_at
      FROM ev GROUP BY oid
    )
    SELECT
      count(*) AS orders_with_events,
      count(*) FILTER (WHERE completed_at IS NOT NULL OR paid_at IS NOT NULL) AS orders_terminal,
      count(*) FILTER (WHERE created_at IS NOT NULL AND prep_at IS NOT NULL) AS chains_created_prepared,
      count(*) FILTER (WHERE created_at IS NOT NULL AND prep_at IS NOT NULL AND ready_at IS NOT NULL) AS chains_created_prepared_ready,
      count(*) FILTER (WHERE created_at IS NOT NULL AND prep_at IS NOT NULL AND ready_at IS NOT NULL AND served_at IS NOT NULL AND paid_at IS NOT NULL) AS chains_full,
      count(*) FILTER (WHERE (created_at IS NOT NULL AND prep_at IS NOT NULL AND prep_at < created_at)
        OR (prep_at IS NOT NULL AND ready_at IS NOT NULL AND ready_at < prep_at)
        OR (ready_at IS NOT NULL AND served_at IS NOT NULL AND served_at < ready_at)
        OR (served_at IS NOT NULL AND paid_at IS NOT NULL AND paid_at < served_at)
      ) AS invalid_sequence_orders,
      0 AS duplicate_transition_orders
    FROM per_order
  `;

  const distributionPromise = prisma.$queryRaw<{ stage: string; count: bigint | number }[]>`
    WITH ev AS (
      SELECT DISTINCT ON ("eventId")
        data->>'orderId' AS oid, type, data->>'from' AS f, data->>'to' AS t, "createdAt"
      FROM "Notification"
      WHERE type IN ('ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS')
    ),
    per_order AS (
      SELECT oid,
        min("createdAt") FILTER (WHERE type = 'ORDER_CREATED') AS created_at,
        min("createdAt") FILTER (WHERE f = 'PENDING' AND t = 'PREPARING') AS prep_at,
        min("createdAt") FILTER (WHERE t = 'READY') AS ready_at,
        min("createdAt") FILTER (WHERE t = 'SERVED') AS served_at,
        min("createdAt") FILTER (WHERE t = 'COMPLETED') AS completed_at,
        min("createdAt") FILTER (WHERE type = 'PAYMENT_SUCCESS') AS paid_at
      FROM ev GROUP BY oid
    ),
    durations AS (
      SELECT oid,
        CASE WHEN created_at IS NOT NULL AND prep_at IS NOT NULL AND prep_at >= created_at
             THEN EXTRACT(EPOCH FROM (prep_at - created_at)) END AS queue,
        CASE WHEN prep_at IS NOT NULL AND ready_at IS NOT NULL AND ready_at >= prep_at
             THEN EXTRACT(EPOCH FROM (ready_at - prep_at)) END AS preparation,
        CASE WHEN ready_at IS NOT NULL AND served_at IS NOT NULL AND served_at >= ready_at
             THEN EXTRACT(EPOCH FROM (served_at - ready_at)) END AS serving,
        CASE WHEN served_at IS NOT NULL AND paid_at IS NOT NULL AND paid_at >= served_at
             THEN EXTRACT(EPOCH FROM (paid_at - served_at)) END AS settlement,
        greatest(
          CASE WHEN created_at IS NOT NULL AND prep_at IS NOT NULL AND prep_at >= created_at
               THEN EXTRACT(EPOCH FROM (prep_at - created_at)) END,
          CASE WHEN prep_at IS NOT NULL AND ready_at IS NOT NULL AND ready_at >= prep_at
               THEN EXTRACT(EPOCH FROM (ready_at - prep_at)) END,
          CASE WHEN ready_at IS NOT NULL AND served_at IS NOT NULL AND served_at >= ready_at
               THEN EXTRACT(EPOCH FROM (served_at - ready_at)) END,
          CASE WHEN served_at IS NOT NULL AND paid_at IS NOT NULL AND paid_at >= served_at
               THEN EXTRACT(EPOCH FROM (paid_at - served_at)) END
        ) AS max_duration
      FROM per_order
      WHERE (paid_at IS NOT NULL OR completed_at IS NOT NULL)
    )
    SELECT stage, count(*) AS count FROM (
      SELECT CASE
          WHEN max_duration IS NULL THEN NULL
          WHEN queue = max_duration THEN 'queue'
          WHEN preparation = max_duration THEN 'preparation'
          WHEN serving = max_duration THEN 'serving'
          WHEN settlement = max_duration THEN 'settlement'
        END AS stage
      FROM durations
    ) dominant
    WHERE stage IS NOT NULL
    GROUP BY stage
  `;

  const [stats, duplicateRows, qualityRows, distributionRows] = await Promise.all([
    statsPromise,
    duplicatesPromise,
    qualityPromise,
    distributionPromise,
  ]);

  const quality = qualityRows[0];
  return {
    stats,
    quality: {
      orders_with_events: quality?.orders_with_events ?? 0,
      orders_terminal: quality?.orders_terminal ?? 0,
      chains_created_prepared: quality?.chains_created_prepared ?? 0,
      chains_created_prepared_ready: quality?.chains_created_prepared_ready ?? 0,
      chains_full: quality?.chains_full ?? 0,
      invalid_sequence_orders: quality?.invalid_sequence_orders ?? 0,
      duplicate_transition_orders: Number(duplicateRows[0]?.duplicate_transition_orders ?? 0),
    },
    distribution: distributionRows,
  };
}
