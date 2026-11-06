import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { listAllTables, listActiveOrders } from '../repositories/table-allocation.repository.js';
import { listItemDemand, getReadinessEvidence } from '../repositories/menu-demand.repository.js';
import { PRESSURE_THRESHOLDS } from './kitchen-load.service.js';
import { getKitchenLoad } from './kitchen-prediction.service.js';
import { getFlowSummary, thresholdsFromEnv, type FlowStage } from './order-flow.service.js';
import { getAllocation } from './table-allocation.service.js';
import { NotFoundError } from '../errors/AppError.js';
import {
  buildOverallPressure,
  computeDemandPressure,
  computeKitchenPressure,
  computeOrderFlowPressure,
  computeTablePressure,
  worstFreshness,
  type NotSupportedComponent,
  type PressureComponent,
  type PressureIndex,
} from './pressure-calculation.service.js';

/**
 * QUEUE PRESSURE INDEX (Novelty 9) — orchestration.
 *
 * This service READS existing Novelty 2/3/4/5 outputs and normalizes them.
 * It does not duplicate any kitchen/order/table/demand computation: every
 * measured value comes from the authoritative service that owns it.
 *
 *   kitchen     -> getKitchenLoad()        (Novelty 2)
 *   orderFlow   -> getFlowSummary()        (Novelty 3)
 *   tables      -> listAllTables()+orders  (Novelty 4 repositories)
 *   demand      -> listItemDemand()        (Novelty 5 repository)
 *
 * FAILURE POLICY (never fake a value):
 *   - a failed source produces NO_DATA for that component only
 *   - a below-gate source produces INSUFFICIENT_DATA, never NORMAL
 *   - overall aggregation still returns, marked with its limitation
 */

export const PRESSURE_METHODOLOGY_VERSION = 'rule-based-decorrelated-v1';

const NOT_SUPPORTED: Record<NotSupportedComponent['signal'], NotSupportedComponent> = {
  reservations: {
    signal: 'reservations',
    label: 'Reservations',
    state: 'NOT_SUPPORTED',
    missingEntities: [
      'Reservation',
      'ReservationGuest',
      'ReservationStatus',
      'time window (startAt/endAt)',
      'party size on a booking',
      'waitlist entry',
    ],
    reason:
      'No reservation entity, state or time window exists in this data model. RestaurantTable.status = RESERVED is a manual staff hold with no booking record behind it, so reservation pressure cannot be derived and is never inferred.',
  },
  inventory: {
    signal: 'inventory',
    label: 'Inventory',
    state: 'NOT_SUPPORTED',
    missingEntities: [
      'InventoryItem',
      'StockMovement',
      'Ingredient',
      'Recipe',
      'RecipeIngredient',
      'PurchaseOrder',
      'Supplier',
      'ReorderPoint',
      'expiry/batch date',
    ],
    reason:
      'No inventory, recipe, purchase or supplier data exists. MenuItem.available is a catalogue listing boolean with no quantity behind it, so it is never treated as a stock level.',
  },
  waste: {
    signal: 'waste',
    label: 'Waste',
    state: 'NOT_SUPPORTED',
    missingEntities: ['WasteRecord', 'waste reason', 'waste quantity', 'waste value'],
    reason:
      'No waste record entity exists. Waste is never inferred from unsold food or from purchased-minus-sold, so waste pressure cannot be computed.',
  },
};

interface SafeResult<T> {
  ok: boolean;
  value: T | null;
  error: string | null;
}

async function attempt<T>(label: string, fn: () => Promise<T>): Promise<SafeResult<T>> {
  const start = process.hrtime.bigint();
  try {
    const value = await fn();
    logger.debug({ label, ms: Number(process.hrtime.bigint() - start) / 1e6 }, 'pressure source ok');
    return { ok: true, value, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err, label }, 'pressure source unavailable — component degrades');
    return { ok: false, value: null, error: message };
  }
}

/** GET /pressure — full Queue Pressure Index. */
export async function getPressureIndex(): Promise<PressureIndex> {
  const nowMs = Date.now();

  const [kitchenResult, flowResult, tablesResult, demandResult] = await Promise.all([
    attempt('kitchen_load', () => getKitchenLoad()),
    attempt('order_flow', () => getFlowSummary()),
    attempt('tables', async () => ({
      tables: await listAllTables(),
      activeOrders: await listActiveOrders(),
    })),
    attempt('demand', async () => ({
      rows: await listItemDemand(),
      evidence: await getReadinessEvidence(),
    })),
  ]);

  const components: PressureComponent[] = [
    await kitchenComponent(kitchenResult, nowMs),
    flowComponent(flowResult, nowMs),
    await tableComponent(tablesResult, nowMs),
    demandComponent(demandResult, nowMs),
  ];

  const freshness = worstFreshness(components, nowMs);
  const overall = buildOverallPressure(components, freshness);

  const bySignal: PressureIndex['components'] = {
    kitchen: components[0]!,
    orderFlow: components[1]!,
    tables: components[2]!,
    demand: components[3]!,
    reservations: NOT_SUPPORTED.reservations,
    inventory: NOT_SUPPORTED.inventory,
    waste: NOT_SUPPORTED.waste,
  };

  return {
    generatedAt: new Date(nowMs).toISOString(),
    overall,
    components: bySignal,
    methodology: {
      version: PRESSURE_METHODOLOGY_VERSION,
      aggregation: 'RULE_BASED_DECORRELATED',
      correlatedGroups: [['kitchen', 'orderFlow']],
      weights: null,
      compositeScore: null,
    },
  };
}

async function kitchenComponent(result: SafeResult<Awaited<ReturnType<typeof getKitchenLoad>>>, nowMs: number): Promise<PressureComponent> {
  if (!result.ok || result.value === null) {
    return computeKitchenPressure({
      nowMs,
      snapshot: null,
      capacityItems: env.KITCHEN_LOAD_CAPACITY,
      elevatedPercent: PRESSURE_THRESHOLDS.elevated,
      highPercent: PRESSURE_THRESHOLDS.high,
      modelVersion: 'baseline-v1',
      lastEventAtMs: null,
    });
  }

  const load = result.value;

  const predicted =
    load.prediction.find((entry) => entry.horizonMinutes === 30) ??
    load.prediction[load.prediction.length - 1] ??
    null;

  return computeKitchenPressure({
    nowMs,
    snapshot: {
      pendingItems: load.current.pendingItems,
      preparingItems: load.current.preparingItems,
      activeOrders: load.current.activeOrders,
      workloadItems: load.current.workloadItems,
    },
    capacityItems: load.current.capacityItems,
    elevatedPercent: PRESSURE_THRESHOLDS.elevated,
    highPercent: PRESSURE_THRESHOLDS.high,
    predictedWorkloadItems: predicted?.predictedWorkloadItems ?? null,
    modelVersion: load.model.version,
    lastEventAtMs: load.dataFreshness.lastEventAt ? Date.parse(load.dataFreshness.lastEventAt) : nowMs,
  });
}

function flowComponent(result: SafeResult<Awaited<ReturnType<typeof getFlowSummary>>>, nowMs: number): PressureComponent {
  const documented = thresholdsFromEnv();
  const documentedElevatedMinutes: Record<string, number> = {};
  const documentedDelayedMinutes: Record<string, number> = {};
  for (const stage of Object.keys(documented) as FlowStage[]) {
    documentedElevatedMinutes[stage] = Math.round(documented[stage].elevatedSec / 60);
    documentedDelayedMinutes[stage] = Math.round(documented[stage].delayedSec / 60);
  }

  if (!result.ok || result.value === null) {
    return computeOrderFlowPressure({
      nowMs,
      activeOrders: [],
      historicalAvailable: false,
      documentedElevatedMinutes,
      documentedDelayedMinutes,
      lastEventAtMs: null,
    });
  }

  const summary = result.value;
  return computeOrderFlowPressure({
    nowMs,
    activeOrders: summary.activeOrders.map((flow) => {
      const bottleneck = flow.primaryBottleneck;
      const stageBaseline = bottleneck ? summary.historical.stages[bottleneck.stage] : undefined;
      return {
        orderId: flow.orderId,
        stage: bottleneck?.stage ?? null,
        status: bottleneck?.status ?? 'NOT_AVAILABLE',
        seconds: bottleneck?.seconds ?? null,
        baselineP75Seconds:
          stageBaseline?.eligible && stageBaseline.p75Seconds !== null
            ? stageBaseline.p75Seconds
            : null,
      };
    }),
    historicalAvailable: summary.historical.available,
    documentedElevatedMinutes,
    documentedDelayedMinutes,
    lastEventAtMs: nowMs,
  });
}

async function tableComponent(
  result: SafeResult<{
    tables: Awaited<ReturnType<typeof listAllTables>>;
    activeOrders: Awaited<ReturnType<typeof listActiveOrders>>;
  }>,
  nowMs: number,
): Promise<PressureComponent> {
  if (!result.ok || result.value === null) {
    return computeTablePressure({
      nowMs,
      totalTables: 0,
      occupiedTables: 0,
      offerableForSmallestParty: 0,
      smallestPartySize: 1,
      availableSeats: 0,
      totalSeats: 0,
      reservationsSupported: false,
      lastEventAtMs: null,
    });
  }

  const { tables, activeOrders } = result.value;
  const activeTableNumbers = new Set(activeOrders.map((order) => order.tableNumber));
  const totalSeats = tables.reduce((sum, table) => sum + table.capacity, 0);
  const occupiedTables = tables.filter(
    (table) => activeTableNumbers.has(table.tableNumber) || table.status === 'OCCUPIED',
  ).length;
  const occupiedSeats = tables
    .filter((table) => activeTableNumbers.has(table.tableNumber) || table.status === 'OCCUPIED')
    .reduce((sum, table) => sum + table.capacity, 0);

  const capacities = tables.map((table) => table.capacity);
  const smallestPartySize = capacities.length > 0 ? Math.min(...capacities) : 1;

  // Reuse Novelty 4's own constraint engine instead of re-implementing the rules.
  let offerableForSmallestParty = 0;
  try {
    const allocation = await getAllocation(smallestPartySize);
    offerableForSmallestParty = allocation.summary.validCandidates;
  } catch (err) {
    logger.warn({ err }, 'table allocation engine unavailable — feasibility falls back to NONE');
  }

  return computeTablePressure({
    nowMs,
    totalTables: tables.length,
    occupiedTables,
    offerableForSmallestParty,
    smallestPartySize,
    availableSeats: Math.max(0, totalSeats - occupiedSeats),
    totalSeats,
    reservationsSupported: false,
    lastEventAtMs: nowMs,
  });
}

function demandComponent(
  result: SafeResult<{
    rows: Awaited<ReturnType<typeof listItemDemand>>;
    evidence: Awaited<ReturnType<typeof getReadinessEvidence>>;
  }>,
  nowMs: number,
): PressureComponent {
  if (!result.ok || result.value === null) {
    return computeDemandPressure({
      nowMs,
      inFlightUnits: 0,
      completedUnits: 0,
      cancelledUnits: 0,
      distinctOrders: 0,
      kitchenCapacityItems: env.KITCHEN_LOAD_CAPACITY,
      timeBasedStatus: 'INSUFFICIENT_DATA',
      distinctDays: 0,
      lastEventAtMs: null,
    });
  }

  const { rows, evidence } = result.value;
  let inFlight = 0;
  let completed = 0;
  let cancelled = 0;
  const orderIds = new Set<string>();
  for (const row of rows) {
    inFlight += row.inFlightUnits;
    completed += row.completedUnits;
    cancelled += row.cancelledUnits;
    if (row.completedUnits + row.inFlightUnits + row.cancelledUnits > 0) orderIds.add(String(row.id));
  }

  return computeDemandPressure({
    nowMs,
    inFlightUnits: inFlight,
    completedUnits: completed,
    cancelledUnits: cancelled,
    distinctOrders: orderIds.size,
    kitchenCapacityItems: env.KITCHEN_LOAD_CAPACITY,
    timeBasedStatus:
      evidence.distinctDays >= 7 && evidence.events >= 50 ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
    distinctDays: evidence.distinctDays,
    lastEventAtMs: nowMs,
  });
}

/** GET /pressure/components — components only, for dashboards that do their own roll-up. */
export async function getPressureComponents(): Promise<{
  generatedAt: string;
  components: PressureIndex['components'];
}> {
  const index = await getPressureIndex();
  return { generatedAt: index.generatedAt, components: index.components };
}

/** GET /pressure/explanation?signal=kitchen — narrative explanation for one signal. */
export async function getPressureExplanation(
  signal: string,
): Promise<{ generatedAt: string; signal: string; explanation: unknown }> {
  const index = await getPressureIndex();

  if (signal === 'overall') {
    return {
      generatedAt: index.generatedAt,
      signal: 'overall',
      explanation: {
        state: index.overall.state,
        summary: index.overall.summary,
        detail: index.overall.detail,
        primarySignals: index.overall.primarySignals,
        contributingSignals: index.overall.contributingSignals,
        methodology: index.methodology,
        limitations: index.overall.limitations,
        freshness: index.overall.freshness,
      },
    };
  }

  // Membership is checked against explicit lists: a `as` cast only affects the
  // type checker, so `index.components['inventory']` would still be truthy at
  // runtime and the measured branch would swallow unsupported signals.
  const measuredSignals = ['kitchen', 'orderFlow', 'tables', 'demand'];
  if ((measuredSignals as readonly string[]).includes(signal)) {
    const measured = index.components[signal as 'kitchen' | 'orderFlow' | 'tables' | 'demand'];
    return {
      generatedAt: index.generatedAt,
      signal,
      explanation: {
        state: measured.state,
        label: measured.label,
        reason: measured.comparison,
        evidence: measured.evidence,
        baseline: measured.baseline,
        deviationPercent: measured.deviationPercent,
        freshness: measured.freshness,
        modelStatus: measured.modelStatus,
        limitations: measured.limitations,
      },
    };
  }

  const unsupportedSignals = ['reservations', 'inventory', 'waste'];
  if ((unsupportedSignals as readonly string[]).includes(signal)) {
    const unsupported = index.components[signal as 'reservations' | 'inventory' | 'waste'];
    return {
      generatedAt: index.generatedAt,
      signal,
      explanation: {
        state: unsupported.state,
        label: unsupported.label,
        reason: unsupported.reason,
        missingEntities: unsupported.missingEntities,
        evidence: [],
        limitations: [
          'This signal is excluded from the overall pressure aggregate; declaring it NOT_SUPPORTED is the only honest reading of the current data model.',
        ],
      },
    };
  }

  throw new NotFoundError('Pressure signal');
}

/**
 * GET /pressure/history — pressure is DERIVED, not stored.
 *
 * There is no PressureSnapshot table and none is introduced here, because
 * historical pressure can be reconstructed honestly from the same recorded
 * event feed the component signals use. Reconstruction is refused whenever the
 * gate that the live signal depends on has not been met, rather than being
 * backfilled with an approximation.
 */
export async function getPressureHistory(input: {
  fromMs: number;
  toMs: number;
  intervalMinutes: number;
}): Promise<{
  generatedAt: string;
  interval: string;
  from: string;
  to: string;
  available: boolean;
  points: { at: string; state: string; reason: string }[];
  note: string;
  limitation: string;
}> {
  const spanMs = input.toMs - input.fromMs;
  const intervalMinutes = input.intervalMinutes;
  const pointCount = Math.floor(spanMs / (intervalMinutes * 60_000));

  // Live pressure depends on a historical baseline that this dataset does not
  // meet. Reconstructing the past with a different rule set would produce a
  // timeline that never corresponded to the live value, so it is refused.
  const live = await getFlowSummary().catch(() => null);
  const historyAvailable = live?.historical.available ?? false;

  if (!historyAvailable) {
    const gate = live?.historical.gate;
    return {
      generatedAt: new Date().toISOString(),
      interval: `${intervalMinutes}m`,
      from: new Date(input.fromMs).toISOString(),
      to: new Date(input.toMs).toISOString(),
      available: false,
      points: [],
      note:
        'Pressure history is unavailable because the recorded event feed does not yet meet the documented baseline gate, so historical pressure states cannot be reconstructed without inventing them.',
      limitation: gate ? `Baseline gate not met: ${gate.reasons.join('; ')}` : 'Historical statistics unavailable.',
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    interval: `${intervalMinutes}m`,
    from: new Date(input.fromMs).toISOString(),
    to: new Date(input.toMs).toISOString(),
    available: false,
    points: [],
    note: `Pressure snapshot storage is not implemented; ${pointCount} intervals were requested but no persisted pressure series exists to read.`,
    limitation:
      'A PressureSnapshot table would be required to serve a real timeline. It is intentionally not added in this phase.',
  };
}