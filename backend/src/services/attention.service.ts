import { logger } from '../config/logger.js';
import {
  getEventFreshness,
  getKitchenBacklog,
  getTableFloor,
  listActiveOrdersBounded,
  listRecentEvents,
  listServedAwaitingPayment,
  type ActiveOrderRow,
  type LatestEventRow,
  type ServedAwaitingPaymentRow,
} from '../repositories/attention.repository.js';
import { getAllocation } from './table-allocation.service.js';
import { getFlowSummary, type OrderFlow } from './order-flow.service.js';

/**
 * ATTENTION QUEUE (Novelty 10).
 *
 * WHAT THIS IS
 *   A derived, read-only view of situations that currently warrant operational
 *   awareness: kitchen backlog, orders past their comparable stage duration,
 *   an unseatable floor, and served bills awaiting settlement.
 *
 * WHAT THIS IS NOT
 *   - Not an alert store. Nothing is persisted, so ACKNOWLEDGED / RESOLVED /
 *     EXPIRED are NOT emitted; the response says so explicitly instead of
 *     pretending to track a lifecycle it cannot.
 *   - Not a notification dump. Notification rows are grouped into ONE item per
 *     condition; five status events for five orders produce ONE "orders are
 *     running long" card, never five cards.
 *   - Not a severity score. `state` is the presentation lifecycle; urgency is
 *     carried by the owning domain's own state (DELAYED, HIGH, backlog size),
 *     which is already evidence-backed upstream.
 *
 * DEDUPLICATION
 *   Item identity is a deterministic function of (type, entityKey). Because the
 *   queue is recomputed from live observations on every request, the same
 *   condition always yields the same id — no random ids, no accumulating rows.
 */

export type AttentionType =
  | 'kitchenBacklog'
  | 'orderDelay'
  | 'tableCapacity'
  | 'paymentPending'
  | 'realtimeDegraded';

export type AttentionState = 'ACTIVE';

export type AttentionSeverity = 'INFO' | 'ATTENTION' | 'URGENT';

export interface AttentionItem {
  /** Deterministic identity: `${type}:${entityKey}`. Stable across requests. */
  id: string;
  type: AttentionType;
  label: string;
  /** Presentation lifecycle. Only ACTIVE is derivable without a store. */
  state: AttentionState;
  lifecycle: {
    supported: AttentionState[];
    acknowledgement: 'NOT_PERSISTED';
    acknowledgementReason: string;
  };
  /**
   * Urgency derived from the OWNING domain's documented state — never an
   * invented 0-100 score.
   */
  severity: AttentionSeverity;
  severityBasis: string;
  /** Grouping key: related rows collapse into one item. */
  entityKey: string;
  /** Affected entities, bounded. */
  entities: string[];
  entityCount: number;
  /** Source service that owns the underlying truth. */
  source: string;
  observedAt: string;
  freshness: 'LIVE' | 'RECENT' | 'STALE';
  description: string;
  evidence: { label: string; observed: string; comparison: string }[];
  /** Navigation target for drill-down — never an action that mutates state. */
  drillDown: { label: string; href: string };
}

export interface AttentionObservation {
  kitchen: { pendingOrders: number; preparingOrders: number; pendingItems: number; preparingItems: number } | null;
  floor: { totalTables: number; occupiedTables: number; availableTables: number; offerableForSmallestParty: number; smallestPartySize: number } | null;
  flows: OrderFlow[] | null;
  flowHistoryAvailable: boolean;
  awaitingPayment: ServedAwaitingPaymentRow[];
  connection: 'LIVE' | 'DEGRADED' | 'OFFLINE';
  lastEventAtMs: number | null;
  nowMs: number;
}

export const ATTENTION_LIMITS = {
  maxEntitiesPerItem: 8,
  maxDelayedOrderEvidence: 5,
} as const;

const SEVERITY_ORDER: Record<AttentionSeverity, number> = { URGENT: 3, ATTENTION: 2, INFO: 1 };

function sortSeverity(items: AttentionItem[]): AttentionItem[] {
  return items.sort(
    (a, b) =>
      SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
      b.entityCount - a.entityCount ||
      a.id.localeCompare(b.id),
  );
}

function lifecycle() {
  return {
    supported: ['ACTIVE'] as AttentionState[],
    acknowledgement: 'NOT_PERSISTED' as const,
    acknowledgementReason:
      'The attention queue is recomputed from live observations on every request and is not stored, so acknowledgement cannot survive a refresh. Adding it would require a persistence layer that does not exist; until then an item is ACTIVE for exactly as long as the underlying condition is observed.',
  };
}

/**
 * PURE derivation of the attention queue from observations.
 *
 * Split out from the I/O so the grouping, severity and wording rules can be
 * unit-tested without a database, and so the same function can be reused for a
 * future stored version without changing behaviour.
 */
export function deriveAttentionItems(input: AttentionObservation): AttentionItem[] {
  const items: AttentionItem[] = [];
  const observedAt = new Date(input.nowMs).toISOString();
  const freshness: AttentionItem['freshness'] =
    input.connection === 'OFFLINE' ? 'STALE' : input.connection === 'DEGRADED' ? 'RECENT' : 'LIVE';

  // --- kitchen backlog ------------------------------------------------------
  if (input.kitchen && input.kitchen.pendingItems + input.kitchen.preparingItems > 0) {
    const workload = input.kitchen.pendingItems + input.kitchen.preparingItems;
    const orders = input.kitchen.pendingOrders + input.kitchen.preparingOrders;
    const urgent = orders >= 8 || workload >= 20;
    items.push({
      id: `kitchenBacklog:${input.kitchen.pendingOrders}+${input.kitchen.preparingOrders}`,
      type: 'kitchenBacklog',
      label: 'Kitchen backlog',
      state: 'ACTIVE',
      lifecycle: lifecycle(),
      severity: urgent ? 'URGENT' : 'ATTENTION',
      severityBasis: urgent
        ? `${orders} active kitchen orders and ${workload} queued items`
        : `${orders} active kitchen orders and ${workload} queued items currently on the board`,
      entityKey: 'kitchen',
      entities: [`${orders} active order${orders === 1 ? '' : 's'}`, `${workload} queued item${workload === 1 ? '' : 's'}`],
      entityCount: orders,
      source: 'Kitchen Load Intelligence (Novelty 2)',
      observedAt,
      freshness,
      description: `${workload} item${workload === 1 ? '' : 's'} are queued across ${orders} active kitchen order${orders === 1 ? '' : 's'}: ${input.kitchen.pendingItems} awaiting preparation, ${input.kitchen.preparingItems} in preparation.`,
      evidence: [
        { label: 'Awaiting preparation', observed: `${input.kitchen.pendingItems} items`, comparison: `across ${input.kitchen.pendingOrders} PENDING orders` },
        { label: 'In preparation', observed: `${input.kitchen.preparingItems} items`, comparison: `across ${input.kitchen.preparingOrders} PREPARING orders` },
      ],
      drillDown: { label: 'Open kitchen board', href: '/kitchen' },
    });
  }

  // --- orders past comparable stage duration --------------------------------
  if (input.flows && input.flows.length > 0) {
    const delayed = input.flows.filter((flow) => flow.primaryBottleneck?.status === 'DELAYED');
    const elevated = input.flows.filter((flow) => flow.primaryBottleneck?.status === 'ELEVATED');

    if (delayed.length > 0) {
      const worst = [...delayed].sort(
        (a, b) => (b.primaryBottleneck?.seconds ?? 0) - (a.primaryBottleneck?.seconds ?? 0),
      )[0]!;
      const stage = worst.primaryBottleneck?.stage ?? 'current';
      const worstSeconds = worst.primaryBottleneck?.seconds ?? 0;
      items.push({
        id: `orderDelay:${stage}:${delayed.length}`,
        type: 'orderDelay',
        label: 'Orders running past their comparable stage duration',
        state: 'ACTIVE',
        lifecycle: lifecycle(),
        severity: delayed.length >= 4 ? 'URGENT' : 'ATTENTION',
        severityBasis: `${delayed.length} order${delayed.length === 1 ? '' : 's'} classified DELAYED by Order Flow Intelligence against the ${input.flowHistoryAvailable ? 'historical stage percentile' : 'documented stage threshold'}`,
        entityKey: `orderDelay:${stage}`,
        entities: delayed.slice(0, ATTENTION_LIMITS.maxEntitiesPerItem).map((flow) => flow.orderId),
        entityCount: delayed.length,
        source: 'Order Flow Intelligence (Novelty 3)',
        observedAt,
        freshness,
        description: `${delayed.length} active order${delayed.length === 1 ? '' : 's'} ${delayed.length === 1 ? 'is' : 'are'} past the comparable ${stage} duration. The longest, ${worst.orderId}, has been in ${stage} for ${Math.round(worstSeconds / 60)} minute${Math.round(worstSeconds / 60) === 1 ? '' : 's'}.`,
        evidence: [
          {
            label: 'Delayed orders',
            observed: `${delayed.length} of ${input.flows.length} active`,
            comparison: `basis: ${input.flowHistoryAvailable ? 'historical P75/P90 stage baseline' : 'documented FLOW_* threshold (historical baseline unavailable)'}`,
          },
          ...delayed.slice(0, ATTENTION_LIMITS.maxDelayedOrderEvidence).map((flow) => ({
            label: flow.orderId,
            observed: `${flow.primaryBottleneck?.stage ?? 'current'} ${Math.round((flow.primaryBottleneck?.seconds ?? 0) / 60)} min`,
            comparison: `table ${flow.tableNumber}, status ${flow.status}`,
          })),
        ],
        drillDown: { label: 'Open order flow', href: '/flow' },
      });
    }

    if (elevated.length > 0 && delayed.length === 0) {
      items.push({
        id: `orderDelay:elevated:${elevated.length}`,
        type: 'orderDelay',
        label: 'Orders above their comparable stage duration',
        state: 'ACTIVE',
        lifecycle: lifecycle(),
        severity: 'INFO',
        severityBasis: `${elevated.length} order${elevated.length === 1 ? '' : 's'} inside the historical P75–P90 band — elevated but not yet delayed`,
        entityKey: 'orderDelay:elevated',
        entities: elevated.slice(0, ATTENTION_LIMITS.maxEntitiesPerItem).map((flow) => flow.orderId),
        entityCount: elevated.length,
        source: 'Order Flow Intelligence (Novelty 3)',
        observedAt,
        freshness,
        description: `${elevated.length} active order${elevated.length === 1 ? '' : 's'} ${elevated.length === 1 ? 'is' : 'are'} running longer than the comparable median for ${elevated.length === 1 ? 'its' : 'their'} current stage, but still inside the expected range.`,
        evidence: [
          {
            label: 'Elevated orders',
            observed: `${elevated.length} of ${input.flows.length} active`,
            comparison: 'between historical P75 and P90',
          },
        ],
        drillDown: { label: 'Open order flow', href: '/flow' },
      });
    }
  }

  // --- floor capacity --------------------------------------------------------
  if (input.floor && input.floor.totalTables > 0 && input.floor.offerableForSmallestParty <= 1) {
    const blocked = input.floor.offerableForSmallestParty === 0;
    items.push({
      id: `tableCapacity:${input.floor.offerableForSmallestParty}`,
      type: 'tableCapacity',
      label: blocked ? 'No table can seat the next party' : 'Only one table can seat the next party',
      state: 'ACTIVE',
      lifecycle: lifecycle(),
      severity: blocked ? 'URGENT' : 'ATTENTION',
      severityBasis: `${input.floor.offerableForSmallestParty} of ${input.floor.totalTables} tables currently satisfy every Smart Table Allocation hard constraint for a party of ${input.floor.smallestPartySize}`,
      entityKey: 'floor',
      entities: [`${input.floor.occupiedTables}/${input.floor.totalTables} tables occupied`],
      entityCount: input.floor.occupiedTables,
      source: 'Smart Table Allocation Intelligence (Novelty 4)',
      observedAt,
      freshness,
      description: blocked
        ? `All but no remaining table satisfies every hard constraint for a party of ${input.floor.smallestPartySize}. ${input.floor.occupiedTables} of ${input.floor.totalTables} tables are occupied and the remaining tables are either held (RESERVED) or too small.`
        : `Exactly one table can currently seat a party of ${input.floor.smallestPartySize}. ${input.floor.occupiedTables} of ${input.floor.totalTables} tables are occupied.`,
      evidence: [
        { label: 'Occupied tables', observed: `${input.floor.occupiedTables} of ${input.floor.totalTables}`, comparison: 'an active order overrides the status column' },
        { label: `Offerable for a party of ${input.floor.smallestPartySize}`, observed: `${input.floor.offerableForSmallestParty}`, comparison: 'capacity, status and active-order constraints all satisfied' },
      ],
      drillDown: { label: 'Open smart allocation', href: '/tables/allocation' },
    });
  }

  // --- served bills awaiting settlement -------------------------------------
  if (input.awaitingPayment.length > 0) {
    const totalCents = input.awaitingPayment.reduce((sum, row) => sum + row.subtotalCents, 0);
    items.push({
      id: `paymentPending:${input.awaitingPayment.length}`,
      type: 'paymentPending',
      label: 'Served orders awaiting settlement',
      state: 'ACTIVE',
      lifecycle: lifecycle(),
      severity: input.awaitingPayment.length >= 4 ? 'ATTENTION' : 'INFO',
      severityBasis: `${input.awaitingPayment.length} order${input.awaitingPayment.length === 1 ? '' : 's'} in SERVED status with no Payment row recorded`,
      entityKey: 'paymentPending',
      entities: input.awaitingPayment.slice(0, ATTENTION_LIMITS.maxEntitiesPerItem).map((row) => row.orderId),
      entityCount: input.awaitingPayment.length,
      source: 'Billing and Payments (core)',
      observedAt,
      freshness,
      description: `${input.awaitingPayment.length} served order${input.awaitingPayment.length === 1 ? '' : 's'} ${input.awaitingPayment.length === 1 ? 'has' : 'have'} no recorded payment. Payment sets the order to COMPLETED in the same transaction, so these bills are outstanding. Total value in scope: ${(totalCents / 100).toFixed(2)}.`,
      evidence: input.awaitingPayment.slice(0, ATTENTION_LIMITS.maxEntitiesPerItem).map((row) => ({
        label: row.orderId,
        observed: `table ${row.tableNumber}`,
        comparison: `status SERVED, no Payment row — ${(row.subtotalCents / 100).toFixed(2)} ex-GST outstanding`,
      })),
      drillDown: { label: 'Open billing', href: '/billing' },
    });
  }

  // --- realtime degradation --------------------------------------------------
  if (input.connection !== 'LIVE') {
    items.push({
      id: `realtimeDegraded:${input.connection}`,
      type: 'realtimeDegraded',
      label: 'Realtime connection degraded',
      state: 'ACTIVE',
      lifecycle: lifecycle(),
      severity: input.connection === 'OFFLINE' ? 'URGENT' : 'INFO',
      severityBasis: `connection state is ${input.connection}`,
      entityKey: 'connection',
      entities: [input.connection],
      entityCount: 1,
      source: 'Realtime + Offline Resilience (Novelty 1 / 8)',
      observedAt,
      freshness: 'STALE',
      description:
        input.connection === 'OFFLINE'
          ? 'The Command Center has no live connection to the backend. Values shown are the last synchronized snapshot and must not be treated as current.'
          : 'The realtime channel is degraded; the Command Center is falling back to periodic refreshes, so values may lag behind the kitchen and floor.',
      evidence: [
        {
          label: 'Last recorded domain event',
          observed: input.lastEventAtMs === null ? 'none recorded' : new Date(input.lastEventAtMs).toISOString(),
          comparison: input.lastEventAtMs === null ? 'event feed empty' : `${Math.max(0, Math.round((input.nowMs - input.lastEventAtMs) / 1000))}s before this snapshot`,
        },
      ],
      drillDown: { label: 'Open connection status', href: '/notifications' },
    });
  }

  return sortSeverity(items);
}

/** GET /command-center/attention — derived attention queue. */
export async function getAttentionQueue(
  connection: 'LIVE' | 'DEGRADED' | 'OFFLINE' = 'LIVE',
): Promise<{ generatedAt: string; items: AttentionItem[]; limits: typeof ATTENTION_LIMITS }> {
  const nowMs = Date.now();

  const [kitchenRows, floorRows, awaitingPayment, flowResult, freshnessRow] = await Promise.all([
    getKitchenBacklog().catch((err) => {
      logger.warn({ err }, 'attention: kitchen backlog unreadable');
      return null;
    }),
    getTableFloor().catch((err) => {
      logger.warn({ err }, 'attention: floor unreadable');
      return null;
    }),
    listServedAwaitingPayment(20).catch((err) => {
      logger.warn({ err }, 'attention: awaiting-payment unreadable');
      return [] as ServedAwaitingPaymentRow[];
    }),
    getFlowSummary().catch((err) => {
      logger.warn({ err }, 'attention: order flow unreadable');
      return null;
    }),
    getEventFreshness().catch(() => ({ lastEventAt: null, distinctOrdersLastHour: 0 })),
  ]);

  // Allocation feasibility is computed by Novelty 4's own engine, not re-derived.
  let offerableForSmallestParty = 0;
  let smallestPartySize = 1;
  if (floorRows && floorRows.length > 0) {
    const capacities = floorRows.map((row) => row.capacity);
    smallestPartySize = Math.min(...capacities);
    const { getAllocation: allocate } = { getAllocation };
    try {
      const allocation = await allocate(smallestPartySize);
      offerableForSmallestParty = allocation.summary.validCandidates;
    } catch (err) {
      logger.warn({ err }, 'attention: allocation engine unavailable — feasibility reported as 0');
    }
  }

  const observation: AttentionObservation = {
    kitchen:
      kitchenRows === null
        ? null
        : {
            pendingOrders: kitchenRows.find((row) => row.status === 'PENDING')?.orders ?? 0,
            preparingOrders: kitchenRows.find((row) => row.status === 'PREPARING')?.orders ?? 0,
            pendingItems: kitchenRows.find((row) => row.status === 'PENDING')?.items ?? 0,
            preparingItems: kitchenRows.find((row) => row.status === 'PREPARING')?.items ?? 0,
          },
    floor:
      floorRows === null
        ? null
        : {
            totalTables: floorRows.length,
            occupiedTables: floorRows.filter((row) => row.activeOrders > 0 || row.status === 'OCCUPIED').length,
            availableTables: floorRows.filter((row) => row.activeOrders === 0 && row.status !== 'OCCUPIED').length,
            offerableForSmallestParty,
            smallestPartySize,
          },
    flows: flowResult?.activeOrders ?? null,
    flowHistoryAvailable: flowResult?.historical.available ?? false,
    awaitingPayment,
    connection,
    lastEventAtMs: freshnessRow.lastEventAt ? freshnessRow.lastEventAt.getTime() : null,
    nowMs,
  };

  return {
    generatedAt: new Date(nowMs).toISOString(),
    items: deriveAttentionItems(observation),
    limits: ATTENTION_LIMITS,
  };
}

/** Recent domain events, grouped so a burst becomes one line, not twenty. */
export interface RecentChange {
  id: string;
  at: string;
  kind: string;
  summary: string;
  entities: string[];
  count: number;
}

export function groupRecentChanges(events: LatestEventRow[], limit: number): RecentChange[] {
  const byBucket = new Map<string, LatestEventRow[]>();
  for (const event of events) {
    // Bucket per type per minute so a burst collapses into one grouped line.
    const minute = new Date(event.createdAt).toISOString().slice(0, 16);
    const key = `${event.type}|${minute}`;
    const bucket = byBucket.get(key);
    if (bucket) bucket.push(event);
    else byBucket.set(key, [event]);
  }

  return [...byBucket.entries()]
    .map(([key, rows]) => {
      const [type = 'UNKNOWN', minute = ''] = key.split('|');
      const entities = [
        ...new Set(
          rows
            .map((row) => row.orderId ?? row.tableNumber)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ),
      ];
      return {
        id: key,
        at: new Date(`${minute}:00.000Z`).toISOString(),
        kind: type,
        summary: describeChange(type, rows.length),
        entities: entities.slice(0, 8),
        count: rows.length,
      };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, limit);
}

function describeChange(type: string, count: number): string {
  const plural = count === 1 ? '' : 's';
  switch (type) {
    case 'ORDER_CREATED':
      return count === 1 ? 'One order was created' : `${count} orders were created`;
    case 'ORDER_STATUS_CHANGED':
      return count === 1 ? 'One order changed status' : `${count} order status changes were recorded`;
    case 'PAYMENT_SUCCESS':
      return count === 1 ? 'One payment was recorded' : `${count} payments were recorded`;
    case 'TABLE_STATUS_CHANGED':
      return count === 1 ? 'One table changed status' : `${count} table status changes were recorded`;
    default:
      return `${count} ${type}${plural} recorded`;
  }
}

export async function getRecentChanges(limit = 8): Promise<RecentChange[]> {
  const events = await listRecentEvents(40).catch((err) => {
    logger.warn({ err }, 'recent changes unreadable');
    return [] as LatestEventRow[];
  });
  return groupRecentChanges(events, limit);
}

/** Bounded active orders for the Command Center overview list. */
export async function getActiveOrdersOverview(limit: number): Promise<ActiveOrderRow[]> {
  return listActiveOrdersBounded(limit).catch((err) => {
    logger.warn({ err }, 'active orders unreadable');
    return [] as ActiveOrderRow[];
  });
}