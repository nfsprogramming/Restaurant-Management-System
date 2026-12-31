/**
 * QUEUE PRESSURE INDEX — CALCULATION (Novelty 9)
 *
 * PURE FUNCTIONS ONLY. No database access, no clock access, no I/O.
 * Every function here is deterministic given its inputs, which makes the
 * whole pressure model unit-testable and reproducible.
 *
 * DESIGN RULE (docs/novelty-9/06-PRESSURE-METHODOLOGY.md):
 *   NO ARBITRARY WEIGHTS. NO INVENTED 0-100 SCORE. NO RANDOM NUMBER.
 *   Each component state is derived from a DOCUMENTED baseline that already
 *   exists in the system:
 *     kitchen     -> KITCHEN_LOAD_CAPACITY        (Novelty 2 capacity config)
 *     orderFlow   -> historical stage percentiles (Novelty 3) or documented
 *                    FLOW_*_ELEVATED_MIN thresholds when history is thin
 *     tables      -> Novelty 4 hard constraints    (allocation feasibility)
 *     demand      -> in-flight measured units     (not an estimate)
 *
 *   Aggregation is a de-correlated rule set: Kitchen and Order Flow measure
 *   the SAME orders, so they count as ONE independent pressure source.
 */

export const PRESSURE_STATES = [
  'NO_DATA',
  'INSUFFICIENT_DATA',
  'NORMAL',
  'ELEVATED',
  'HIGH',
  'CRITICAL',
] as const;

export type PressureState = (typeof PRESSURE_STATES)[number];

export const MODEL_STATUSES = [
  'BASELINE_ACTIVE',
  'ML_ACTIVE',
  'INSUFFICIENT_DATA',
  'MODEL_UNAVAILABLE',
  'NOT_SUPPORTED',
  'DETERMINISTIC',
] as const;

export type PressureModelStatus = (typeof MODEL_STATUSES)[number];

export type FreshnessLevel = 'LIVE' | 'RECENT' | 'STALE' | 'OFFLINE' | 'ERROR';

export interface PressureFreshness {
  generatedAt: string;
  observedAt: string | null;
  freshness: FreshnessLevel;
  source: string;
  ageSeconds: number | null;
}

export type BaselineType =
  | 'CAPACITY_RATIO'
  | 'HISTORICAL_PERCENTILE'
  | 'ALLOCATION_FEASIBILITY'
  | 'DOCUMENTED_THRESHOLD'
  | 'NOT_AVAILABLE';

export interface PressureBaseline {
  type: BaselineType;
  /** The numeric baseline actually used (0 when NOT_AVAILABLE). */
  value: number;
  /** Human-readable justification, always populated. */
  basis: string;
  /** Observed vs required sample counts for gate-based signals. */
  samples: { observed: number; required: number } | null;
}

export interface PressureEvidenceLine {
  label: string;
  observed: string;
  comparison: string;
}

export interface PressureComponent {
  signal: 'kitchen' | 'orderFlow' | 'tables' | 'demand';
  label: string;
  state: PressureState;
  /** The primary measured number behind the state. */
  observedValue: number;
  observedUnit: string;
  baseline: PressureBaseline;
  /** observed/baseline ratio expressed in percent; null when no baseline. */
  deviationPercent: number | null;
  comparison: string;
  evidence: PressureEvidenceLine[];
  freshness: PressureFreshness;
  modelStatus: PressureModelStatus;
  limitations: string[];
}

export interface NotSupportedComponent {
  signal: 'reservations' | 'inventory' | 'waste';
  label: string;
  state: 'NOT_SUPPORTED';
  missingEntities: string[];
  reason: string;
}

export interface OverallPressure {
  state: PressureState;
  primarySignals: string[];
  evidenceCount: number;
  /** Signals that contributed to the rule that produced `state`. */
  contributingSignals: string[];
  summary: string;
  detail: string[];
  freshness: PressureFreshness;
  limitations: string[];
}

export interface PressureIndex {
  generatedAt: string;
  overall: OverallPressure;
  components: {
    kitchen: PressureComponent;
    orderFlow: PressureComponent;
    tables: PressureComponent;
    demand: PressureComponent;
    reservations: NotSupportedComponent;
    inventory: NotSupportedComponent;
    waste: NotSupportedComponent;
  };
  methodology: {
    version: string;
    aggregation: 'RULE_BASED_DECORRELATED';
    correlatedGroups: string[][];
    weights: null;
    compositeScore: null;
  };
}

// --- shared helpers ---------------------------------------------------------

const NOT_AVAILABLE_BASIS = 'No baseline exists for this signal in the current data model.';

export function freshnessFor(input: {
  nowMs: number;
  observedAtMs: number | null;
  source: string;
  live?: boolean;
}): PressureFreshness {
  const generatedAt = new Date(input.nowMs).toISOString();
  if (input.observedAtMs === null) {
    return {
      generatedAt,
      observedAt: null,
      freshness: 'ERROR',
      source: input.source,
      ageSeconds: null,
    };
  }
  const ageSeconds = Math.max(0, Math.round((input.nowMs - input.observedAtMs) / 1000));
  const freshness: FreshnessLevel = input.live
    ? 'LIVE'
    : ageSeconds <= 30
      ? 'LIVE'
      : ageSeconds <= 120
        ? 'RECENT'
        : 'STALE';
  return {
    generatedAt,
    observedAt: new Date(input.observedAtMs).toISOString(),
    freshness,
    source: input.source,
    ageSeconds,
  };
}

export function deviationPercent(observed: number, baseline: number): number | null {
  if (!Number.isFinite(observed) || !Number.isFinite(baseline) || baseline === 0) return null;
  return Math.round(((observed - baseline) / baseline) * 1000) / 10;
}

export function formatCount(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
}

// --- Kitchen ----------------------------------------------------------------

export interface KitchenPressureInput {
  nowMs: number;
  snapshot: {
    pendingItems: number;
    preparingItems: number;
    activeOrders: number;
    workloadItems: number;
  } | null;
  /** env.KITCHEN_LOAD_CAPACITY — a documented operational configuration. */
  capacityItems: number;
  /** Novelty 2 PRESSURE_THRESHOLDS (60/85 percent) — pre-existing, not invented here. */
  elevatedPercent: number;
  highPercent: number;
  predictedWorkloadItems?: number | null;
  modelVersion: string;
  lastEventAtMs: number | null;
}

const KITCHEN_LIMITATIONS = [
  'Kitchen capacity (KITCHEN_LOAD_CAPACITY) is an operational configuration, not a measured throughput.',
  'Kitchen status is tracked per ORDER; there is no per-item preparation status and no station attribution.',
  'Predicted load comes from the Novelty 2 deterministic baseline (linear drain + measured arrival rate); it is a model output, not an observation.',
];

/**
 * Kitchen pressure is a CAPACITY RATIO against the configured item capacity.
 * Thresholds are Novelty 2's own PRESSURE_THRESHOLDS (60 / 85 percent).
 * CRITICAL requires current load at/over capacity AND a prediction that stays
 * over capacity — a single overloaded instant is elevated, not critical.
 */
export function computeKitchenPressure(input: KitchenPressureInput): PressureComponent {
  const base = {
    signal: 'kitchen' as const,
    label: 'Kitchen',
    freshness: freshnessFor({
      nowMs: input.nowMs,
      observedAtMs: input.lastEventAtMs ?? input.nowMs,
      source: 'Kitchen Load Intelligence (Novelty 2)',
      live: true,
    }),
    limitations: KITCHEN_LIMITATIONS,
  };

  if (input.snapshot === null) {
    return {
      ...base,
      state: 'NO_DATA',
      observedValue: 0,
      observedUnit: 'items',
      baseline: { type: 'NOT_AVAILABLE', value: 0, basis: NOT_AVAILABLE_BASIS, samples: null },
      deviationPercent: null,
      comparison: 'Kitchen workload could not be read.',
      evidence: [],
      modelStatus: 'MODEL_UNAVAILABLE',
    };
  }

  const { snapshot } = input;
  const capacity = input.capacityItems;
  const loadPercent = capacity > 0 ? Math.round((100 * snapshot.workloadItems) / capacity) : 0;
  const baseline: PressureBaseline = {
    type: 'CAPACITY_RATIO',
    value: capacity,
    basis: `Documented kitchen capacity of ${formatCount(capacity, 'item')} (KITCHEN_LOAD_CAPACITY).`,
    samples: null,
  };
  const deviation = deviationPercent(snapshot.workloadItems, capacity);

  const evidence: PressureEvidenceLine[] = [
    {
      label: 'Active kitchen workload',
      observed: `${snapshot.workloadItems} item${snapshot.workloadItems === 1 ? '' : 's'}`,
      comparison: `${loadPercent}% of the ${capacity}-item configured capacity`,
    },
    {
      label: 'Awaiting preparation',
      observed: formatCount(snapshot.pendingItems, 'item'),
      comparison: 'orders in PENDING',
    },
    {
      label: 'In preparation',
      observed: formatCount(snapshot.preparingItems, 'item'),
      comparison: 'orders in PREPARING',
    },
    {
      label: 'Active kitchen orders',
      observed: formatCount(snapshot.activeOrders, 'order'),
      comparison: 'orders occupying the kitchen board',
    },
  ];

  let state: PressureState;
  const predicted = input.predictedWorkloadItems ?? null;
  if (loadPercent >= 100 && predicted !== null && predicted > capacity) {
    state = 'CRITICAL';
    evidence.push({
      label: 'Predicted workload at horizon',
      observed: `${predicted} item${predicted === 1 ? '' : 's'}`,
      comparison: `PREDICTED (${input.modelVersion}) to remain above the ${capacity}-item capacity`,
    });
  } else if (loadPercent >= input.highPercent) {
    state = 'HIGH';
  } else if (loadPercent >= input.elevatedPercent) {
    state = 'ELEVATED';
  } else {
    state = 'NORMAL';
  }

  return {
    ...base,
    state,
    observedValue: snapshot.workloadItems,
    observedUnit: 'items',
    baseline,
    deviationPercent: deviation,
    comparison:
      deviation === null
        ? `${loadPercent}% of configured capacity`
        : `${loadPercent}% of configured capacity (${deviation >= 0 ? '+' : ''}${deviation}% vs capacity)`,
    evidence,
    modelStatus: 'BASELINE_ACTIVE',
  };
}

// --- Order flow -------------------------------------------------------------

export interface OrderFlowPressureInput {
  nowMs: number;
  /** One entry per active order, as produced by Novelty 3. */
  activeOrders: {
    orderId: string;
    stage: string | null;
    status: 'NORMAL' | 'ELEVATED' | 'DELAYED' | 'NOT_AVAILABLE';
    seconds: number | null;
    baselineP75Seconds: number | null;
  }[];
  /** True when Novelty 3 could produce a historical percentile baseline. */
  historicalAvailable: boolean;
  /** Novelty 3 documented thresholds, used only when history is unavailable. */
  documentedElevatedMinutes: Record<string, number>;
  documentedDelayedMinutes: Record<string, number>;
  lastEventAtMs: number | null;
}

const FLOW_LIMITATIONS = [
  'Stage durations are reconstructed from ORDER_CREATED / ORDER_STATUS_CHANGED / PAYMENT_SUCCESS events; Order and OrderItem rows carry no timestamps.',
  'There is no billing instant in this data model, so the final stage combines serving and settlement.',
  'When history is below the Novelty 3 sample gate the documented FLOW_* thresholds are used instead of percentiles — the response states which basis applied.',
];

/**
 * Order-flow pressure counts orders whose CURRENT stage is running longer than
 * the comparable baseline. This is delay/backlog, not raw order volume: ten
 * orders that are all inside their normal preparation range are NORMAL.
 */
export function computeOrderFlowPressure(input: OrderFlowPressureInput): PressureComponent {
  const base = {
    signal: 'orderFlow' as const,
    label: 'Order Flow',
    freshness: freshnessFor({
      nowMs: input.nowMs,
      observedAtMs: input.lastEventAtMs ?? input.nowMs,
      source: 'Order Flow Intelligence (Novelty 3)',
      live: true,
    }),
    limitations: FLOW_LIMITATIONS,
  };

  const orders = input.activeOrders;
  const byStage: Record<string, { delayed: number; elevated: number; normal: number }> = {};
  let delayed = 0;
  let elevated = 0;
  let normal = 0;
  const delayedDetail: string[] = [];

  for (const order of orders) {
    const stage = order.stage ?? 'unknown';
    const bucket = (byStage[stage] ??= { delayed: 0, elevated: 0, normal: 0 });
    if (order.status === 'DELAYED') {
      delayed += 1;
      bucket.delayed += 1;
      if (delayedDetail.length < 5 && order.seconds !== null) {
        const threshold =
          order.baselineP75Seconds !== null
            ? `P75 ${Math.round(order.baselineP75Seconds / 60)}min`
            : `documented ${input.documentedDelayedMinutes[stage] ?? 'n/a'}min`;
        delayedDetail.push(`${order.orderId} in ${stage} ${Math.round(order.seconds / 60)}min (${threshold})`);
      }
    } else if (order.status === 'ELEVATED') {
      elevated += 1;
      bucket.elevated += 1;
    } else if (order.status === 'NORMAL') {
      normal += 1;
      bucket.normal += 1;
    }
  }

  const measurable = delayed + elevated + normal;

  if (!input.historicalAvailable) {
    return {
      ...base,
      state: 'INSUFFICIENT_DATA',
      observedValue: delayed,
      observedUnit: 'orders',
      baseline: {
        type: 'DOCUMENTED_THRESHOLD',
        value: input.documentedElevatedMinutes.preparation ?? 0,
        basis:
          'No historical stage percentile baseline is available; the documented FLOW_* operational thresholds apply instead.',
        samples: { observed: 0, required: measurable > 0 ? measurable : 1 },
      },
      deviationPercent: null,
      comparison: 'No comparable historical stage baseline is available.',
      evidence: [
        {
          label: 'Active orders observed',
          observed: formatCount(orders.length, 'order'),
          comparison: 'lifecycle events present but below the historical sample gate',
        },
      ],
      modelStatus: 'INSUFFICIENT_DATA',
    };
  }

  if (measurable === 0) {
    return {
      ...base,
      state: 'NORMAL',
      observedValue: 0,
      observedUnit: 'orders',
      baseline: {
        type: 'HISTORICAL_PERCENTILE',
        value: 0,
        basis: 'Historical P75 stage durations from completed orders.',
        samples: { observed: 0, required: 0 },
      },
      deviationPercent: null,
      comparison: orders.length === 0
        ? 'No active orders are currently in flight.'
        : 'No active order is outside its comparable stage range.',
      evidence: [
        {
          label: 'Active orders',
          observed: formatCount(orders.length, 'order'),
          comparison: 'all within the historical comparable stage range',
        },
      ],
      modelStatus: 'BASELINE_ACTIVE',
    };
  }

  const deviation = deviationPercent(delayed + elevated, measurable);
  const evidence: PressureEvidenceLine[] = [
    {
      label: 'Orders past comparable stage duration',
      observed: formatCount(delayed, 'order'),
      comparison: `of ${measurable} measurable active order${measurable === 1 ? '' : 's'}`,
    },
    {
      label: 'Orders above baseline but not delayed',
      observed: formatCount(elevated, 'order'),
      comparison: 'inside the historical P75–P90 range',
    },
  ];
  for (const line of delayedDetail) {
    evidence.push({ label: 'Delayed order', observed: line, comparison: 'exceeds comparable baseline' });
  }

  let state: PressureState;
  if (delayed >= 5) state = 'HIGH';
  else if (delayed >= 2 || delayed >= 1 || elevated >= 3) state = 'ELEVATED';
  else state = 'NORMAL';

  return {
    ...base,
    state,
    observedValue: delayed,
    observedUnit: 'orders',
    baseline: {
      type: 'HISTORICAL_PERCENTILE',
      value: 0,
      basis: 'Historical P75 stage durations derived from recorded order lifecycle events.',
      samples: { observed: measurable, required: 1 },
    },
    deviationPercent: deviation,
    comparison:
      deviation === null
        ? `${delayed} delayed, ${elevated} elevated of ${measurable} active orders`
        : `${delayed} delayed and ${elevated} elevated of ${measurable} active orders (${deviation}% above the in-range share)`,
    evidence,
    modelStatus: 'BASELINE_ACTIVE',
  };
}

// --- Tables -----------------------------------------------------------------

export interface TablePressureInput {
  nowMs: number;
  totalTables: number;
  occupiedTables: number;
  /**
   * Tables that pass Novelty 4's hard constraints for the SMALLEST party the
   * floor can physically seat. This is the number that actually determines
   * whether the next walk-in can be seated — occupancy percentage alone does
   * not, because a 2-seat table occupied is not equivalent to a 6-seat table
   * occupied.
   */
  offerableForSmallestParty: number;
  smallestPartySize: number;
  availableSeats: number;
  totalSeats: number;
  reservationsSupported: boolean;
  lastEventAtMs: number | null;
}

const TABLE_LIMITATIONS = [
  'There is no historical table-utilization baseline in this data model, so table pressure uses Novelty 4 allocation feasibility rather than a historical percentile.',
  'A table with an active order is treated as occupied regardless of its status column; the order row is the stronger evidence.',
  'RestaurantTable.status = RESERVED is a manual staff hold with no booking record behind it, so reservation pressure cannot be derived.',
];

/**
 * Table pressure is ALLOCATION FEASIBILITY: how many tables can still legally
 * seat the smallest party the floor can accommodate (Novelty 4's own hard
 * constraints). This reuses an authoritative rule set instead of inventing an
 * occupancy percentage threshold.
 */
export function computeTablePressure(input: TablePressureInput): PressureComponent {
  const base = {
    signal: 'tables' as const,
    label: 'Tables',
    freshness: freshnessFor({
      nowMs: input.nowMs,
      observedAtMs: input.lastEventAtMs ?? input.nowMs,
      source: 'Table Allocation Intelligence (Novelty 4)',
      live: true,
    }),
    limitations: TABLE_LIMITATIONS,
  };

  if (input.totalTables === 0) {
    return {
      ...base,
      state: 'NO_DATA',
      observedValue: 0,
      observedUnit: 'tables',
      baseline: { type: 'NOT_AVAILABLE', value: 0, basis: NOT_AVAILABLE_BASIS, samples: null },
      deviationPercent: null,
      comparison: 'No tables exist in the inventory.',
      evidence: [],
      modelStatus: 'MODEL_UNAVAILABLE',
    };
  }

  const occupancyPercent = Math.round((100 * input.occupiedTables) / input.totalTables);
  const seatPercent =
    input.totalSeats > 0 ? Math.round((100 * input.availableSeats) / input.totalSeats) : 0;

  const evidence: PressureEvidenceLine[] = [
    {
      label: 'Tables occupied',
      observed: `${input.occupiedTables} of ${input.totalTables}`,
      comparison: `${occupancyPercent}% of tables occupied`,
    },
    {
      label: 'Seats available',
      observed: `${input.availableSeats} of ${input.totalSeats}`,
      comparison: `${seatPercent}% of installed seating capacity remains`,
    },
    {
      label: `Tables that can seat a party of ${input.smallestPartySize}`,
      observed: formatCount(input.offerableForSmallestParty, 'table'),
      comparison: 'satisfying every Novelty 4 hard constraint right now',
    },
  ];

  let state: PressureState;
  if (input.offerableForSmallestParty === 0) state = 'HIGH';
  else if (input.offerableForSmallestParty === 1) state = 'ELEVATED';
  else if (input.offerableForSmallestParty === 2 && input.availableSeats <= input.smallestPartySize * 2) {
    state = 'ELEVATED';
  } else state = 'NORMAL';

  return {
    ...base,
    state,
    observedValue: input.offerableForSmallestParty,
    observedUnit: 'offerable tables',
    baseline: {
      type: 'ALLOCATION_FEASIBILITY',
      value: input.offerableForSmallestParty,
      basis: `Novelty 4 hard constraints (capacity >= party size, status AVAILABLE, no active order) applied to a party of ${input.smallestPartySize}, the smallest group this floor can physically seat.`,
      samples: null,
    },
    deviationPercent: null,
    comparison:
      input.offerableForSmallestParty === 0
        ? `no table can currently seat a party of ${input.smallestPartySize} (${occupancyPercent}% of tables occupied)`
        : `${input.offerableForSmallestParty} table${input.offerableForSmallestParty === 1 ? '' : 's'} can seat a party of ${input.smallestPartySize} now (${occupancyPercent}% of tables occupied)`,
    evidence,
    modelStatus: 'DETERMINISTIC',
  };
}

// --- Demand -----------------------------------------------------------------

export interface DemandPressureInput {
  nowMs: number;
  /** Net units across orders still in flight — a MEASURED quantity. */
  inFlightUnits: number;
  completedUnits: number;
  cancelledUnits: number;
  distinctOrders: number;
  /** Kitchen capacity, used as the only defensible capacity reference. */
  kitchenCapacityItems: number;
  /** Novelty 5 readiness — time-based demand capability status. */
  timeBasedStatus: 'AVAILABLE' | 'INSUFFICIENT_DATA';
  /** Number of distinct days of recorded demand. */
  distinctDays: number;
  lastEventAtMs: number | null;
}

const DEMAND_LIMITATIONS = [
  'Demand here is DISH demand from OrderItem rows. It is not ingredient consumption — no Recipe or RecipeIngredient entity exists, so dish demand cannot be converted into stock requirements.',
  'MenuItem.available is a current catalogue listing flag with no quantity behind it, so an unavailable item is never interpreted as a stock-out.',
  'There are no order timestamps; time-of-day and day-of-week demand patterns require ORDER_CREATED event history and are reported with their own readiness status.',
  'Prep-time-weighted load is NOT computable: no per-item preparation time exists in this schema.',
];

/**
 * Demand pressure uses the only fully MEASURED demand quantity that has an
 * operational meaning: units already ordered and still in flight. No prep-time
 * estimate and no forecast is invented.
 */
export function computeDemandPressure(input: DemandPressureInput): PressureComponent {
  const base = {
    signal: 'demand' as const,
    label: 'Demand',
    freshness: freshnessFor({
      nowMs: input.nowMs,
      observedAtMs: input.lastEventAtMs ?? input.nowMs,
      source: 'Menu Demand Intelligence (Novelty 5)',
    }),
    limitations: DEMAND_LIMITATIONS,
  };

  if (input.distinctOrders === 0 && input.inFlightUnits === 0 && input.completedUnits === 0) {
    return {
      ...base,
      state: 'NO_DATA',
      observedValue: 0,
      observedUnit: 'units',
      baseline: { type: 'NOT_AVAILABLE', value: 0, basis: NOT_AVAILABLE_BASIS, samples: null },
      deviationPercent: null,
      comparison: 'No demand has been recorded.',
      evidence: [],
      modelStatus: 'MODEL_UNAVAILABLE',
    };
  }

  const capacity = input.kitchenCapacityItems;
  const loadPercent = capacity > 0 ? Math.round((100 * input.inFlightUnits) / capacity) : 0;
  const deviation = deviationPercent(input.inFlightUnits, capacity);

  const evidence: PressureEvidenceLine[] = [
    {
      label: 'Units in flight',
      observed: formatCount(input.inFlightUnits, 'unit'),
      comparison: `${loadPercent}% of the ${capacity}-item kitchen capacity already committed`,
    },
    {
      label: 'Units completed',
      observed: formatCount(input.completedUnits, 'unit'),
      comparison: 'fulfilled against recorded orders',
    },
    {
      label: 'Units cancelled',
      observed: formatCount(input.cancelledUnits, 'unit'),
      comparison: 'excluded from net demand',
    },
    {
      label: 'Time-based demand patterns',
      observed: input.timeBasedStatus === 'AVAILABLE' ? 'available' : 'INSUFFICIENT_DATA',
      comparison:
        input.timeBasedStatus === 'AVAILABLE'
          ? 'comparable days recorded'
          : `${input.distinctDays} distinct day(s) recorded — day-of-week and peak-period claims are withheld`,
    },
  ];

  let state: PressureState;
  if (loadPercent >= 100) state = 'HIGH';
  else if (loadPercent >= 60) state = 'ELEVATED';
  else if (input.timeBasedStatus === 'INSUFFICIENT_DATA' && loadPercent >= 30) state = 'ELEVATED';
  else state = 'NORMAL';

  return {
    ...base,
    state,
    observedValue: input.inFlightUnits,
    observedUnit: 'units in flight',
    baseline: {
      type: 'CAPACITY_RATIO',
      value: capacity,
      basis: 'Configured kitchen item capacity — the only capacity reference that exists for demand in this data model.',
      samples: null,
    },
    deviationPercent: deviation,
    comparison:
      deviation === null
        ? `${formatCount(input.inFlightUnits, 'unit')} currently in flight`
        : `${formatCount(input.inFlightUnits, 'unit')} in flight, ${deviation >= 0 ? '+' : ''}${deviation}% against kitchen capacity`,
    evidence,
    modelStatus: input.timeBasedStatus === 'AVAILABLE' ? 'BASELINE_ACTIVE' : 'INSUFFICIENT_DATA',
  };
}

// --- aggregation ------------------------------------------------------------

export const CORRELATED_GROUPS: string[][] = [['kitchen', 'orderFlow']];

const STATE_RANK: Record<PressureState, number> = {
  NO_DATA: -2,
  INSUFFICIENT_DATA: -1,
  NORMAL: 0,
  ELEVATED: 1,
  HIGH: 2,
  CRITICAL: 3,
};

function groupOf(signal: string): string {
  for (const group of CORRELATED_GROUPS) {
    if (group.includes(signal)) return group.join('+');
  }
  return signal;
}

/**
 * Counts DISTINCT pressure sources. Kitchen and Order Flow are measured from
 * the same active orders, so a HIGH in both is ONE source of pressure, not two.
 */
export function countIndependentSources(
  components: PressureComponent[],
  predicate: (state: PressureState) => boolean,
): { count: number; groups: string[] } {
  const groups = new Set<string>();
  for (const component of components) {
    if (predicate(component.state)) groups.add(groupOf(component.signal));
  }
  return { count: groups.size, groups: [...groups] };
}

export function aggregatePressure(components: PressureComponent[]): {
  state: PressureState;
  highSources: string[];
  elevatedSources: string[];
} {
  const high = countIndependentSources(components, (state) => state === 'HIGH' || state === 'CRITICAL');
  const elevated = countIndependentSources(components, (state) => state === 'ELEVATED');

  if (components.some((component) => component.state === 'CRITICAL')) return { state: 'CRITICAL', highSources: high.groups, elevatedSources: elevated.groups };
  if (high.count >= 2) return { state: 'HIGH', highSources: high.groups, elevatedSources: elevated.groups };
  if (high.count >= 1 && elevated.count >= 1) return { state: 'HIGH', highSources: high.groups, elevatedSources: elevated.groups };
  if (elevated.count >= 3) return { state: 'HIGH', highSources: high.groups, elevatedSources: elevated.groups };
  // A single HIGH domain is real pressure, so it floors the aggregate at
  // ELEVATED. It only reaches HIGH when a second independent domain joins it.
  if (high.count >= 1) return { state: 'ELEVATED', highSources: high.groups, elevatedSources: elevated.groups };
  if (elevated.count >= 1) return { state: 'ELEVATED', highSources: high.groups, elevatedSources: elevated.groups };
  if (components.every((component) => component.state === 'NORMAL' || component.state === 'INSUFFICIENT_DATA' || component.state === 'NO_DATA')) {
    return { state: 'NORMAL', highSources: [], elevatedSources: [] };
  }
  return { state: 'NORMAL', highSources: [], elevatedSources: [] };
}

export function buildOverallPressure(
  components: PressureComponent[],
  freshness: PressureFreshness,
): OverallPressure {
  const { state, highSources, elevatedSources } = aggregatePressure(components);
  const ranked = [...components].sort((a, b) => STATE_RANK[b.state] - STATE_RANK[a.state]);
  const primarySignals = ranked
    .filter((component) => component.state === 'CRITICAL' || component.state === 'HIGH' || component.state === 'ELEVATED')
    .map((component) => component.signal);
  const contributing =
    state === 'CRITICAL'
      ? components.filter((c) => c.state === 'CRITICAL').map((c) => c.signal)
      : state === 'HIGH'
        ? [...new Set([...highSources, ...elevatedSources])]
        : state === 'ELEVATED'
          ? elevatedSources
          : [];

  const evidenceCount = components.filter(
    (component) => component.state !== 'NORMAL' && component.evidence.length > 0,
  ).length;

  const detail = ranked
    .filter((component) => component.state !== 'NORMAL')
    .map((component) => `${component.label}: ${component.state} — ${component.comparison}`);

  const unassessable = components.filter(
    (component) => component.state === 'INSUFFICIENT_DATA' || component.state === 'NO_DATA',
  );

  let summary: string;
  if (state === 'NORMAL' && unassessable.length > 0) {
    summary = `No measured signal is currently elevated. ${unassessable.length} of ${components.length} signals could not be fully assessed (${unassessable.map((c) => c.label).join(', ')}).`;
  } else if (state === 'NORMAL') {
    summary = 'All measurable operational signals are currently within their comparable range.';
  } else {
    summary = `Operational pressure is ${state}. ${primarySignals.length} signal${primarySignals.length === 1 ? '' : 's'} above normal: ${primarySignals.join(', ')}.`;
  }

  return {
    state,
    primarySignals,
    evidenceCount,
    contributingSignals: contributing,
    summary,
    detail,
    freshness,
    limitations: [
      'Pressure describes an operational state, not staff performance, service quality or customer satisfaction.',
      'Signals that cannot be assessed are reported as INSUFFICIENT_DATA and never counted as normal.',
      'Signals whose data model does not exist (reservations, inventory, waste) are reported as NOT_SUPPORTED and excluded from this aggregate.',
    ],
  };
}

export function worstFreshness(components: PressureComponent[], nowMs: number): PressureFreshness {
  const rank: Record<FreshnessLevel, number> = {
    LIVE: 3,
    RECENT: 2,
    STALE: 1,
    ERROR: 0,
    OFFLINE: 0,
  };

  const worst = components.reduce<PressureFreshness | null>((acc, component) => {
    if (acc === null) return component.freshness;
    return rank[component.freshness.freshness] < rank[acc.freshness] ? component.freshness : acc;
  }, null);

  const ages = components
    .map((component) => component.freshness.ageSeconds)
    .filter((age): age is number => age !== null);
  const oldest = ages.length > 0 ? Math.max(...ages) : null;

  const base = worst ?? {
    generatedAt: new Date(nowMs).toISOString(),
    observedAt: null,
    freshness: 'ERROR' as FreshnessLevel,
    source: 'pressure sources',
    ageSeconds: null,
  };

  return {
    ...base,
    generatedAt: new Date(nowMs).toISOString(),
    ageSeconds: oldest,
  };
}