import { prisma } from '../config/database.js';
import type { OrderWithItems } from './order.repository.js';
import * as kitchenRepo from './kitchen.repository.js';

/**
 * Kitchen-load persistence (Novelty 2 — predictive kitchen load).
 *
 * Two very different data sources feed the prediction:
 *
 * 1. CURRENT kitchen state — the Order table itself. There is deliberately NO
 *    new query shape here: the snapshot reuses kitchenRepo.listKitchenOrders
 *    so the load metric can never drift from the board the kitchen staff see
 *    (single source of truth for "which orders are in the kitchen").
 *
 * 2. EVENT HISTORY — Notification rows are the only time-stamped records the
 *    system keeps (orders carry no timestamps; see
 *    docs/novelty-2/01-KITCHEN-PREDICTION-DATA-AUDIT.md). Arrival rate is
 *    derived from ORDER_CREATED rows within a bounded window, deduplicated by
 *    eventId (each event fans out to every ADMIN+STAFF recipient). Queries are
 *    bounded by createdAt and covered by the (type, createdAt) index — no
 *    unbounded scans on dashboard refresh.
 */

/** Orders currently occupying the kitchen: PENDING + PREPARING (board semantics). */
export function listKitchenActiveOrders(): Promise<OrderWithItems[]> {
  return kitchenRepo.listKitchenOrders(['PENDING', 'PREPARING']);
}

export interface ArrivalEvent {
  eventId: string;
  createdAt: Date;
}

/** Raw ORDER_CREATED notification rows since `since` (per-recipient duplicates). */
export function listArrivalEventsSince(since: Date): Promise<ArrivalEvent[]> {
  return prisma.notification.findMany({
    where: { type: 'ORDER_CREATED', createdAt: { gte: since } },
    select: { eventId: true, createdAt: true },
  });
}

/**
 * Latest domain-event timestamp per type (bounded index scans, no full-table
 * max). Orders themselves cannot answer "how fresh is the data" — they have
 * no timestamps.
 */
export async function getLastEventAt(): Promise<Date | null> {
  const types = ['ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS'];
  const maxes = await Promise.all(
    types.map((type) =>
      prisma.notification.aggregate({
        where: { type },
        _max: { createdAt: true },
      }),
    ),
  );
  const candidates = maxes
    .map((row) => row._max.createdAt)
    .filter((value): value is Date => value instanceof Date);
  if (candidates.length === 0) return null;
  return new Date(Math.max(...candidates.map((value) => value.getTime())));
}

/**
 * Deduplicated, chronologically sorted arrival instants since `since`.
 * DISTINCT(eventId) collapses the per-recipient fan-out; an event's instant is
 * identical across its duplicate rows (single publish time), so taking the
 * first row per eventId is exact, not an approximation.
 */
export async function listDistinctArrivalTimes(since: Date): Promise<Date[]> {
  const rows = await listArrivalEventsSince(since);
  const seen = new Set<string>();
  const times: Date[] = [];
  for (const row of rows) {
    if (seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    times.push(row.createdAt);
  }
  times.sort((a, b) => a.getTime() - b.getTime());
  return times;
}

/**
 * ML-readiness evidence (GET /kitchen/load/model). Aggregate-only queries over
 * bounded event history — never per-row dumps. The chain query reconstructs
 * PENDING→PREPARING→READY instants from status-change events; item-level
 * detail is checked by comparing historical arrival orderIds against Order
 * rows that still exist (load-test cleanups deleted orders but notifications
 * have no FK to them).
 */
export interface MlEvidence {
  firstArrivalAt: Date | null;
  lastArrivalAt: Date | null;
  distinctArrivals: number;
  chainsPrepared: number;
  chainsCompleted: number;
  medianPrepSeconds: number | null;
  historicalOrderCount: number;
  liveOrderCount: number;
}

interface ChainRow {
  prep_started: bigint | number;
  ready: bigint | number;
  median_seconds: number | null;
}

export async function getMlEvidence(): Promise<MlEvidence> {
  const [firstArrival, lastArrival, distinctArrivals, chains, liveOrderCount] = await Promise.all([
    prisma.notification.aggregate({
      where: { type: 'ORDER_CREATED' },
      _min: { createdAt: true },
    }),
    prisma.notification.aggregate({
      where: { type: 'ORDER_CREATED' },
      _max: { createdAt: true },
    }),
    prisma.$queryRaw<[{ count: bigint }]>`
      SELECT count(DISTINCT "eventId") AS count
      FROM "Notification"
      WHERE type = 'ORDER_CREATED'
    `,
    prisma.$queryRaw<ChainRow[]>`
      WITH per_order AS (
        SELECT
          data->>'orderId' AS oid,
          min("createdAt") FILTER (WHERE data->>'from' = 'PENDING' AND data->>'to' = 'PREPARING') AS prep_start,
          min("createdAt") FILTER (WHERE data->>'to' = 'READY') AS ready_at
        FROM "Notification"
        WHERE type = 'ORDER_STATUS_CHANGED'
        GROUP BY data->>'orderId'
      )
      SELECT
        count(prep_start) AS prep_started,
        count(ready_at) AS ready,
        percentile_cont(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM (ready_at - prep_start))
        ) FILTER (WHERE prep_start IS NOT NULL AND ready_at IS NOT NULL) AS median_seconds
      FROM per_order
    `,
    prisma.order.count(),
  ]);

  const chain = chains[0] ?? { prep_started: 0, ready: 0, median_seconds: null };
  const historicalRows = await prisma.$queryRaw<[{ count: bigint }]>`
    SELECT count(DISTINCT data->>'orderId') AS count
    FROM "Notification"
    WHERE type = 'ORDER_CREATED' AND data->>'orderId' IS NOT NULL
  `;
  const history = historicalRows[0].count;

  return {
    firstArrivalAt: firstArrival._min.createdAt,
    lastArrivalAt: lastArrival._max.createdAt,
    distinctArrivals: Number(distinctArrivals[0].count),
    chainsPrepared: Number(chain.prep_started),
    chainsCompleted: Number(chain.ready),
    medianPrepSeconds: chain.median_seconds === null ? null : Number(chain.median_seconds),
    historicalOrderCount: Number(history),
    liveOrderCount,
  };
}
