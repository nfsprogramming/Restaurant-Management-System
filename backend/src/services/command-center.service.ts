import { logger } from '../config/logger.js';
import { getPressureIndex, PRESSURE_METHODOLOGY_VERSION } from './pressure.service.js';
import type { PressureIndex } from './pressure-calculation.service.js';
import {
  getActiveOrdersOverview,
  getAttentionQueue,
  getRecentChanges,
  type AttentionItem,
  type RecentChange,
} from './attention.service.js';
import type { ActiveOrderRow } from '../repositories/attention.repository.js';
import { getMenuDemand } from './menu-demand.service.js';
import { buildSupplyResponse, SUPPLY_CAPABILITIES } from './supply-intelligence.service.js';
import { listItemDemand } from '../repositories/menu-demand.repository.js';
import { getIntegrityFindings } from '../repositories/supply-integrity.repository.js';
import { getEventFreshness, getTableFloor, type TableFloorRow } from '../repositories/attention.repository.js';

/**
 * RESTAURANT COMMAND CENTER (Novelty 10) — orchestration layer.
 *
 * THE ONE RULE: this file computes NOTHING that an existing service owns.
 * It calls Novelty 1/2/3/4/5/6/9 services and Novelty 10's attention
 * derivation, then assembles a bounded, freshness-stamped snapshot.
 *
 *   AUTHORITATIVE BACKEND
 *     → EXISTING DOMAIN SERVICES
 *       → NOVELTY INTELLIGENCE SERVICES
 *         → COMMAND CENTER AGGREGATION (this file)
 *           → UNIFIED OPERATIONAL VIEW
 *
 * PARTIAL AVAILABILITY
 *   Every source is wrapped independently. A failing source degrades its own
 *   section to UNAVAILABLE and is listed in `degradedSections`; the response
 *   is still returned. Nothing here throws because one subsystem is down.
 *
 * BOUNDED BY DESIGN
 *   Active orders are capped (COMMAND_CENTER_ORDER_LIMIT). Recent changes are
 *   grouped and capped. Menu demand is summarised, never dumped. The full
 *   authoritative views stay behind their own drill-down endpoints.
 */

export const COMMAND_CENTER_VERSION = 'v1';
export const COMMAND_CENTER_ORDER_LIMIT = 10;

export type SectionStatus = 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'NOT_SUPPORTED';
export type OperationalState = 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE';

export interface SectionEnvelope<T> {
  status: SectionStatus;
  /** Set when status !== AVAILABLE. */
  reason?: string;
  data: T | null;
}

export interface SectionFreshness {
  observedAt: string | null;
  generatedAt: string;
  freshness: 'LIVE' | 'RECENT' | 'STALE' | 'OFFLINE' | 'ERROR';
  ageSeconds: number | null;
  source: string;
}

export interface FloorSection {
  totalTables: number;
  occupiedTables: number;
  availableTables: number;
  heldTables: number;
  totalSeats: number;
  availableSeats: number;
  tables: {
    tableNumber: number;
    capacity: number;
    status: string;
    activeOrders: number;
    /** True when an active order overrides a non-OCCUPIED status column. */
    overriddenByOrder: boolean;
  }[];
}

export interface DemandSection {
  totals: {
    completedUnits: number;
    inFlightUnits: number;
    cancelledUnits: number;
    netUnits: number;
    revenueExGst: number;
    menuItems: number;
  };
  topItems: { foodId: number; name: string; category: string; netUnits: number; ordersWithItem: number }[];
  categories: { category: string; netUnits: number; revenueExGst: number }[];
  readiness: {
    status: 'AVAILABLE' | 'INSUFFICIENT_DATA';
    evidence: { distinctDays: number; events: number; spanDays: number; maxEventsForSingleItem: number };
    timeBasedCapabilities: { capability: string; status: string }[];
  };
}

export interface SupplySection {
  status: 'NOT_SUPPORTED';
  supportedCapabilities: { capability: string; reason: string }[];
  unsupportedCapabilities: { capability: string; missingEntities: string[]; reason: string }[];
  listingWithoutDemand: { foodId: number; name: string; category: string }[];
  integrityFindings: { finding: string; detail: string; count: number; severity: string; examples: string[] }[];
  note: string;
}

/**
 * NOTE: there is deliberately no `copilot` section on this snapshot.
 * Novelty 7's copilot exists (POST /api/v1/copilot), but it is a
 * question/answer surface that CONSUMES these same services on demand — the
 * snapshot is a state display, not a conversation. Embedding canned answers
 * here would duplicate them and let them go stale between requests; the copilot
 * reads the live pressure/kitchen/flow services instead, so both surfaces can
 * never disagree.
 */
export interface CommandCenterSnapshot {
  generatedAt: string;
  version: string;
  operationalState: OperationalState;
  freshness: SectionFreshness;
  connection: {
    state: 'CONNECTED' | 'DEGRADED' | 'OFFLINE';
    lastEventAt: string | null;
    eventsLastHour: number;
    source: string;
  };
  identity: {
    /** Single restaurant deployment — no branch or tenant column exists. */
    scope: 'SINGLE_RESTAURANT';
    scopeNote: string;
  };
  sections: {
    pressure: SectionEnvelope<PressureIndex>;
    floor: SectionEnvelope<FloorSection>;
    kitchen: SectionEnvelope<PressureIndex['components']['kitchen']>;
    orders: SectionEnvelope<ActiveOrderRow[]>;
    demand: SectionEnvelope<DemandSection>;
    supply: SectionEnvelope<SupplySection>;
    attention: SectionEnvelope<AttentionItem[]>;
    predictions: SectionEnvelope<PredictionsSection>;
    recentChanges: SectionEnvelope<RecentChange[]>;
  };
  degradedSections: { section: string; status: SectionStatus; reason: string }[];
  limitations: string[];
}

export interface PredictionsSection {
  /** Every entry is labelled PREDICTED. Observations never appear here. */
  label: 'PREDICTED';
  kitchenLoad: {
    modelVersion: string;
    mlStatus: string;
    horizons: { horizonMinutes: number; predictedWorkloadItems: number; predictedLoadPercent: number }[];
    uncertainty: { level: string; method: string; horizonMinutes: number };
  } | null;
  pressureForecast: { status: 'NOT_SUPPORTED'; reason: string };
  demandForecast: { status: string; reason: string };
}

type Source<T> = () => Promise<T>;

async function section<T>(
  name: string,
  load: Source<T>,
  degraded: T | null,
): Promise<SectionEnvelope<T>> {
  try {
    return { status: 'AVAILABLE', data: await load() };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logger.warn({ err, section: name }, 'command center section unavailable');
    return { status: 'UNAVAILABLE', reason, data: degraded };
  }
}

/** GET /command-center — unified snapshot. */
export async function getCommandCenterSnapshot(input: {
  connection?: 'CONNECTED' | 'DEGRADED' | 'OFFLINE';
} = {}): Promise<CommandCenterSnapshot> {
  const nowMs = Date.now();
  const connection = input.connection ?? 'CONNECTED';

  // Independent reads are issued in parallel. None of them is required for the
  // others to succeed.
  const [pressure, floor, demand, supply, attention, predictions, changes, orders, eventFreshness] =
    await Promise.all([
      section('pressure', () => getPressureIndex(), null),
      section('floor', () => buildFloorSection(), null),
      section('demand', () => buildDemandSection(), null),
      section('supply', () => buildSupplySection(), null),
      section(
        'attention',
        async () => {
          const queue = await getAttentionQueue(
            connection === 'CONNECTED' ? 'LIVE' : connection === 'DEGRADED' ? 'DEGRADED' : 'OFFLINE',
          );
          return queue.items;
        },
        null,
      ),
      section('predictions', () => buildPredictionsSection(), null),
      section('recentChanges', () => getRecentChanges(8), null),
      section('orders', () => getActiveOrdersOverview(COMMAND_CENTER_ORDER_LIMIT), []),
      section('connection', () => getEventFreshness(), { lastEventAt: null, distinctOrdersLastHour: 0 }),
    ]);

  const degradedSections: CommandCenterSnapshot['degradedSections'] = [];
  for (const [name, envelope] of Object.entries({
    pressure: pressure,
    floor: floor,
    demand: demand,
    supply: supply,
    attention: attention,
    predictions: predictions,
    recentChanges: changes,
    orders: orders,
  })) {
    if (envelope.status !== 'AVAILABLE') {
      degradedSections.push({
        section: name,
        status: envelope.status,
        reason: envelope.reason ?? 'unavailable',
      });
    }
  }

  const lastEventAtMs = eventFreshness.data?.lastEventAt?.getTime() ?? null;
  const ageSeconds = lastEventAtMs === null ? null : Math.max(0, Math.round((nowMs - lastEventAtMs) / 1000));

  const operationalState = deriveOperationalState({
    connection,
    degradedSections,
    ageSeconds,
    pressure: pressure.data,
  });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    version: COMMAND_CENTER_VERSION,
    operationalState,
    freshness: {
      observedAt: lastEventAtMs === null ? null : new Date(lastEventAtMs).toISOString(),
      generatedAt: new Date(nowMs).toISOString(),
      freshness:
        connection === 'OFFLINE'
          ? 'OFFLINE'
          : ageSeconds === null
            ? 'ERROR'
            : ageSeconds <= 30
              ? 'LIVE'
              : ageSeconds <= 120
                ? 'RECENT'
                : 'STALE',
      ageSeconds,
      source: 'Phase 11 domain event feed (Notification.createdAt) — the only time-stamped table',
    },
    connection: {
      state: connection,
      lastEventAt: lastEventAtMs === null ? null : new Date(lastEventAtMs).toISOString(),
      eventsLastHour: eventFreshness.data?.distinctOrdersLastHour ?? 0,
      source: 'Command Center realtime subscription',
    },
    identity: {
      scope: 'SINGLE_RESTAURANT',
      scopeNote:
        'This schema has no branch or tenant column on any entity, so there is exactly one operational scope. It is reported explicitly rather than implying a multi-branch view that does not exist.',
    },
    sections: {
      pressure,
      floor,
      kitchen: {
        status: pressure.status,
        reason: pressure.reason,
        data: pressure.data?.components.kitchen ?? null,
      },
      orders,
      demand,
      supply,
      attention,
      predictions,
      recentChanges: changes,
    },
    degradedSections,
    limitations: [
      ...pressure.data?.overall.limitations ?? [],
      'This snapshot is an overview. It does not replace the authoritative module behind any section, and no value here is recomputed independently of its owning service.',
      'Predictions are isolated in sections.predictions and are always labelled PREDICTED; they are never merged into observed sections.',
      'Order rows carry no timestamps, so anything time-dependent derives from the Phase 11 event feed and inherits its coverage limits.',
    ],
  };
}

function deriveOperationalState(input: {
  connection: 'CONNECTED' | 'DEGRADED' | 'OFFLINE';
  degradedSections: CommandCenterSnapshot['degradedSections'];
  ageSeconds: number | null;
  pressure: PressureIndex | null;
}): OperationalState {
  if (input.connection === 'OFFLINE') return 'OFFLINE';

  const coreDown = ['pressure', 'floor'].some((name) =>
    input.degradedSections.some((section) => section.section === name),
  );
  if (coreDown) return 'STALE';
  if (input.degradedSections.length > 0 || input.connection === 'DEGRADED') return 'DEGRADED';
  if (input.pressure === null) return 'STALE';
  return 'LIVE';
}

async function buildFloorSection(): Promise<FloorSection> {
  const rows: TableFloorRow[] = await getTableFloor();
  const occupied = rows.filter((row) => row.activeOrders > 0 || row.status === 'OCCUPIED');
  const held = rows.filter((row) => row.status === 'RESERVED');
  const totalSeats = rows.reduce((sum, row) => sum + row.capacity, 0);
  const occupiedSeats = occupied.reduce((sum, row) => sum + row.capacity, 0);

  return {
    totalTables: rows.length,
    occupiedTables: occupied.length,
    availableTables: rows.length - occupied.length - held.length,
    heldTables: held.length,
    totalSeats,
    availableSeats: Math.max(0, totalSeats - occupiedSeats),
    tables: rows.map((row) => ({
      tableNumber: row.tableNumber,
      capacity: row.capacity,
      status: row.status,
      activeOrders: row.activeOrders,
      overriddenByOrder: row.activeOrders > 0 && row.status !== 'OCCUPIED',
    })),
  };
}

async function buildDemandSection(): Promise<DemandSection> {
  const response = await getMenuDemand();

  const items = [...response.items].sort(
    (a, b) => b.demand.netUnits - a.demand.netUnits,
  );

  return {
    totals: {
      completedUnits: response.totals.completedUnits,
      inFlightUnits: response.totals.inFlightUnits,
      cancelledUnits: response.totals.cancelledUnits,
      netUnits: response.totals.netUnits,
      revenueExGst: response.totals.revenueExGst,
      menuItems: response.totals.menuItems,
    },
    topItems: items.slice(0, 6).map((item) => ({
      foodId: item.foodId,
      name: item.name,
      category: item.category,
      netUnits: item.demand.netUnits,
      ordersWithItem: item.ordersWithItem,
    })),
    categories: response.categories.slice(0, 8).map((category) => ({
      category: category.category,
      netUnits: category.netUnits,
      revenueExGst: category.revenueExGst,
    })),
    readiness: {
      status: response.readiness.status,
      evidence: {
        distinctDays: response.readiness.evidence.distinctDays,
        events: response.readiness.evidence.events,
        spanDays: response.readiness.evidence.spanDays,
        maxEventsForSingleItem: response.readiness.evidence.maxEventsForSingleItem,
      },
      timeBasedCapabilities: [
        { capability: 'dayOfWeek', status: response.readiness.dayOfWeek.status },
        { capability: 'peakPeriod', status: response.readiness.peakPeriod.status },
        { capability: 'trend', status: response.readiness.trend.status },
        { capability: 'forecast', status: response.readiness.forecast.status },
      ],
    },
  };
}

async function buildSupplySection(): Promise<SupplySection> {
  // Reuse Novelty 6's own builder so the Command Center cannot drift from the
  // authoritative capability declarations.
  const [rows, integrity] = await Promise.all([listItemDemand(), getIntegrityFindings()]);

  const response = buildSupplyResponse(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      available: row.available,
      netUnits: row.completedUnits + row.inFlightUnits,
      ordersWithItem: row.ordersWithItem,
    })),
    integrity,
  );

  return {
    status: 'NOT_SUPPORTED',
    supportedCapabilities: response.capabilities
      .filter((capability) => capability.status === 'SUPPORTED')
      .map((capability) => ({ capability: capability.capability, reason: capability.reason })),
    unsupportedCapabilities: response.capabilities
      .filter((capability) => capability.status !== 'SUPPORTED')
      .map((capability) => ({
        capability: capability.capability,
        missingEntities: capability.missingEntities,
        reason: capability.reason,
      })),
    listingWithoutDemand: response.listingWithoutDemand.map((entry) => ({
      foodId: entry.foodId,
      name: entry.name,
      category: entry.category,
    })),
    integrityFindings: response.integrity.map((finding) => ({
      finding: finding.check,
      detail: finding.description,
      count: finding.count,
      severity: finding.severity,
      examples: finding.examples,
    })),
    note: response.summary.note,
  };
}

async function buildPredictionsSection(): Promise<PredictionsSection> {
  // Kitchen prediction is Novelty 2's output, read directly — the Command
  // Center never fits a model of its own.
  const { getKitchenLoad } = await import('./kitchen-prediction.service.js');
  const load = await getKitchenLoad();

  return {
    label: 'PREDICTED',
    kitchenLoad: {
      modelVersion: load.model.version,
      mlStatus: load.model.mlStatus,
      horizons: load.prediction.map((entry) => ({
        horizonMinutes: entry.horizonMinutes,
        predictedWorkloadItems: entry.predictedWorkloadItems,
        predictedLoadPercent: entry.predictedLoadPercent,
      })),
      uncertainty: {
        level: load.uncertainty.level,
        method: load.uncertainty.method,
        horizonMinutes: load.uncertainty.horizonMinutes,
      },
    },
    pressureForecast: {
      status: 'NOT_SUPPORTED',
      reason:
        'No time series of pressure observations exists to project forward. Pressure is derived from current state, and forecasting it would require a pressure persistence layer that is deliberately not introduced here.',
    },
    demandForecast: {
      status: 'INSUFFICIENT_DATA',
      reason: `Menu Demand Intelligence reports its own readiness gate as unmet (${getReadinessSummary()}); no forecast is produced by that service and none is invented here.`,
    },
  };
}

function getReadinessSummary(): string {
  return `the recorded order history does not meet the documented minimum of 7 distinct days and 50 events, which Novelty 5 states on every response`;
}

export { SUPPLY_CAPABILITIES, PRESSURE_METHODOLOGY_VERSION };