import { env } from '../config/env.js';
import {
  kitchenDataFreshness,
  kitchenPredictionDuration,
  kitchenPredictionFallbacks,
} from '../metrics/index.js';
import {
  getLastEventAt,
  getMlEvidence,
  listDistinctArrivalTimes,
  listKitchenActiveOrders,
  type MlEvidence,
} from '../repositories/kitchen-load.repository.js';
import { PredictionUnavailableError } from '../errors/AppError.js';
import {
  computeActiveSnapshot,
  loadPercent,
  pressureFor,
  type KitchenActiveSnapshot,
} from './kitchen-load.service.js';
import { buildExplanations, type Explanation } from './kitchen-explanation.service.js';

/**
 * BASELINE kitchen-load prediction (Novelty 2) — deterministic, explainable,
 * no ML. docs/novelty-2/02-KITCHEN-LOAD-DEFINITION.md defines the formula;
 * docs/novelty-2/04-MODEL-TRAINING.md records why ML is NOT activated on the
 * current dataset (synthetic load-test events, degenerate durations, no
 * item-level history). This service is the ONLY prediction path that exists.
 *
 *   Ŵ(h) = max(0, W0 − drained(h)) + expectedNew(h)
 *
 *   drained(h)     = min(W0, (capacity / serviceTimeMin) · h)
 *                    — the kitchen's assumed aggregate throughput, an
 *                    OPERATIONAL CONFIGURATION, not a measured constant
 *                    (no kitchen timestamps exist to measure it from).
 *   expectedNew(h) = λ · h · avgItemsPerOrder
 *                    — λ is MEASURED from ORDER_CREATED domain events in the
 *                    trailing window (Notification is the only time-stamped
 *                    table); when no event history is available λ = 0 and the
 *                    response says so instead of inventing demand.
 *
 * Current state and prediction are kept strictly separate (never mixed): the
 * `current` block is a live measurement, the `prediction` block is model
 * output, and every prediction carries its model version.
 */

export const BASELINE_MODEL_VERSION = 'baseline-v1';
export const PREDICTION_SOURCE = 'baseline-v1';

export type MlStatus = 'NOT_ACTIVATED' | 'ELIGIBLE_NO_TRAINER';

// --- horizon configuration ---------------------------------------------------

export function parseHorizons(raw: string): number[] {
  const parsed = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 240);
  const unique = [...new Set(parsed)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : [10, 20, 30];
}

// --- arrival statistics ------------------------------------------------------

export interface ArrivalStats {
  /** Trailing-window length the arrival rate is measured over (minutes). */
  windowMinutes: number;
  /** Distinct arrivals per consecutive window, OLDEST → NEWEST (length = bucketCount). */
  bucketArrivals: number[];
  /** Windows containing at least one observed arrival. */
  bucketsWithData: number;
  /** Distinct arrivals across the whole queried span. */
  distinctArrivals: number;
  /** Distinct arrivals in the most recent window. */
  trailingWindowArrivals: number;
  /** trailingWindowArrivals / windowMinutes — 0.0 when no history is available. */
  ratePerMinute: number;
  /** false when the event-history query itself failed (degraded mode). */
  available: boolean;
}

/**
 * Buckets arrival instants into consecutive windows ending at `nowMs`.
 * Zero buckets inside the queried span are REAL observed quiet windows (the
 * event feed has been live); "the system was not recording" is handled by the
 * bucketsWithData gate in uncertaintyFor, not by dropping zeros.
 */
export function buildArrivalStats(
  times: Date[],
  nowMs: number,
  windowMinutes: number,
  bucketCount: number,
  available: boolean,
): ArrivalStats {
  const windowMs = windowMinutes * 60_000;
  const buckets = new Array<number>(bucketCount).fill(0);
  let distinctArrivals = 0;

  for (const time of times) {
    const age = nowMs - time.getTime();
    if (age < 0 || age >= windowMs * bucketCount) continue;
    const index = bucketCount - 1 - Math.floor(age / windowMs);
    buckets[index] = (buckets[index] ?? 0) + 1;
    distinctArrivals += 1;
  }

  const trailingWindowArrivals = buckets[bucketCount - 1] ?? 0;
  return {
    windowMinutes,
    bucketArrivals: buckets,
    bucketsWithData: buckets.filter((count) => count > 0).length,
    distinctArrivals,
    trailingWindowArrivals,
    ratePerMinute: available ? trailingWindowArrivals / windowMinutes : 0,
    available,
  };
}

export interface ItemsPerOrder {
  value: number;
  measured: boolean;
}

/**
 * Average items per order, used to convert observed ORDER arrivals into item
 * workload. Measured from the live active pipeline when it is non-empty
 * (the only orders whose item detail still exists); otherwise the configured
 * operational default is used and `measured` says so.
 */
export function itemsPerOrder(snapshot: KitchenActiveSnapshot, fallback: number): ItemsPerOrder {
  if (snapshot.activeOrders > 0 && snapshot.workloadItems > 0) {
    return { value: snapshot.workloadItems / snapshot.activeOrders, measured: true };
  }
  return { value: fallback, measured: false };
}

// --- baseline prediction math ------------------------------------------------

export interface HorizonPrediction {
  horizonMinutes: number;
  /** Workload still in the queue at the horizon (current items not yet drained). */
  carriedItems: number;
  /** Current workload the assumed throughput completes before the horizon. */
  drainedItems: number;
  /** New item workload expected from observed arrival demand. */
  expectedNewItems: number;
  /** carriedItems + expectedNewItems — the predicted kitchen workload. */
  predictedWorkloadItems: number;
  /** round(100 · predictedWorkloadItems / capacity). */
  predictedLoadPercent: number;
  /** Load-percent range implied by arrival dispersion; null when not computable. */
  rangeLoadPercent: [number, number] | null;
}

export function predictHorizon(
  snapshot: KitchenActiveSnapshot,
  capacityItems: number,
  serviceTimeMin: number,
  horizonMinutes: number,
  stats: ArrivalStats,
  avgItems: ItemsPerOrder,
  sigmaItemsAtHorizon: number | null,
): HorizonPrediction {
  const throughputPerMinute = capacityItems / serviceTimeMin;
  const drainedItems = Math.min(snapshot.workloadItems, throughputPerMinute * horizonMinutes);
  const carriedItems = snapshot.workloadItems - drainedItems;
  const expectedNewItems = stats.available
    ? stats.ratePerMinute * horizonMinutes * avgItems.value
    : 0;
  const predictedWorkloadItems = carriedItems + expectedNewItems;

  let rangeLoadPercent: [number, number] | null = null;
  if (sigmaItemsAtHorizon !== null) {
    const low = Math.max(0, predictedWorkloadItems - sigmaItemsAtHorizon);
    const high = predictedWorkloadItems + sigmaItemsAtHorizon;
    rangeLoadPercent = [
      Math.round((100 * low) / capacityItems),
      Math.round((100 * high) / capacityItems),
    ];
  }

  return {
    horizonMinutes,
    carriedItems: round2(carriedItems),
    drainedItems: round2(drainedItems),
    expectedNewItems: round2(expectedNewItems),
    predictedWorkloadItems: round2(predictedWorkloadItems),
    predictedLoadPercent: loadPercent(predictedWorkloadItems, capacityItems),
    rangeLoadPercent,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// --- uncertainty -------------------------------------------------------------

export type UncertaintyLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNAVAILABLE';

export interface Uncertainty {
  level: UncertaintyLevel;
  /** How the level was derived — always reported, even when UNAVAILABLE. */
  method: string;
  /** σ of the predicted item workload at the horizon; null when not computable. */
  sigmaItems: number | null;
  /** Coefficient of variation of observed window demand; null when not computable. */
  coefficientOfVariation: number | null;
}

/** Windows of observed history required before dispersion is treated as meaningful. */
export const MIN_BUCKETS_FOR_UNCERTAINTY = 3;

/**
 * Uncertainty from the OBSERVED dispersion of window demand — never a made-up
 * confidence percentage. Requires ≥3 windows containing events; with fewer we
 * cannot distinguish "quiet" from "not recording yet", so the honest answer is
 * UNAVAILABLE and no range is shown.
 */
export function uncertaintyFor(
  stats: ArrivalStats,
  avgItems: ItemsPerOrder,
  horizonMinutes: number,
): Uncertainty {
  if (!stats.available || stats.bucketsWithData < MIN_BUCKETS_FOR_UNCERTAINTY) {
    return {
      level: 'UNAVAILABLE',
      method: 'requires at least '
        + MIN_BUCKETS_FOR_UNCERTAINTY
        + ' arrival windows with observed events',
      sigmaItems: null,
      coefficientOfVariation: null,
    };
  }

  const windowArrivals = stats.bucketArrivals;
  const mean = windowArrivals.reduce((sum, value) => sum + value, 0) / windowArrivals.length;
  const variance =
    windowArrivals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / windowArrivals.length;
  const sigmaOrders = Math.sqrt(variance);
  const coefficientOfVariation = mean > 0 ? sigmaOrders / mean : null;
  if (coefficientOfVariation === null) {
    return {
      level: 'UNAVAILABLE',
      method: 'no observed arrivals to measure dispersion from',
      sigmaItems: null,
      coefficientOfVariation: null,
    };
  }

  // σ of demand for h minutes scales with √(h / window) (windows are i.i.d.).
  const sigmaItems = sigmaOrders * avgItems.value * Math.sqrt(horizonMinutes / stats.windowMinutes);
  const level: UncertaintyLevel =
    coefficientOfVariation < 0.25 ? 'LOW' : coefficientOfVariation < 0.75 ? 'MEDIUM' : 'HIGH';

  return {
    level,
    method: 'coefficient of variation of observed arrival windows (Low < 0.25, Medium < 0.75)',
    sigmaItems,
    coefficientOfVariation,
  };
}

// --- ML readiness gate -------------------------------------------------------

export interface MlThresholdCheck {
  name: string;
  required: string;
  observed: string;
  passed: boolean;
}

export interface MlReadiness {
  eligible: boolean;
  status: MlStatus;
  reasons: string[];
  thresholds: MlThresholdCheck[];
}

export const ML_THRESHOLDS = {
  MIN_HISTORY_DAYS: 14,
  MIN_ARRIVALS: 500,
  MIN_PREP_CHAINS: 300,
  MIN_MEDIAN_PREP_SECONDS: 60,
} as const;

/**
 * Data-driven gate for switching predictions to an ML model. Everything is
 * measured from the actual event history — no threshold is waived. The
 * current database fails 4 of 5 checks (see docs/novelty-2/04), so the
 * baseline stays the active model and the response says so.
 */
export function evaluateMlReadiness(evidence: MlEvidence): MlReadiness {
  const historyDays =
    evidence.firstArrivalAt && evidence.lastArrivalAt
      ? (evidence.lastArrivalAt.getTime() - evidence.firstArrivalAt.getTime()) / 86_400_000
      : 0;
  const itemDetailAvailable = evidence.liveOrderCount >= evidence.distinctArrivals;

  const thresholds: MlThresholdCheck[] = [
    {
      name: 'history_span_days',
      required: `>= ${ML_THRESHOLDS.MIN_HISTORY_DAYS}`,
      observed: historyDays.toFixed(1),
      passed: historyDays >= ML_THRESHOLDS.MIN_HISTORY_DAYS,
    },
    {
      name: 'distinct_order_arrivals',
      required: `>= ${ML_THRESHOLDS.MIN_ARRIVALS}`,
      observed: String(evidence.distinctArrivals),
      passed: evidence.distinctArrivals >= ML_THRESHOLDS.MIN_ARRIVALS,
    },
    {
      name: 'preparation_chains_pending_to_ready',
      required: `>= ${ML_THRESHOLDS.MIN_PREP_CHAINS}`,
      observed: String(evidence.chainsCompleted),
      passed: evidence.chainsCompleted >= ML_THRESHOLDS.MIN_PREP_CHAINS,
    },
    {
      name: 'median_preparation_seconds',
      required: `>= ${ML_THRESHOLDS.MIN_MEDIAN_PREP_SECONDS} (non-degenerate)`,
      observed: evidence.medianPrepSeconds === null ? 'n/a' : evidence.medianPrepSeconds.toFixed(2),
      passed:
        evidence.medianPrepSeconds !== null
        && evidence.medianPrepSeconds >= ML_THRESHOLDS.MIN_MEDIAN_PREP_SECONDS,
    },
    {
      name: 'item_level_history_available',
      required: 'historical order rows still present for feature join',
      observed: `${evidence.liveOrderCount} of ${evidence.historicalOrderCount} historical orders exist`,
      passed: itemDetailAvailable,
    },
  ];

  const failed = thresholds.filter((check) => !check.passed);
  return {
    eligible: failed.length === 0,
    status: failed.length === 0 ? 'ELIGIBLE_NO_TRAINER' : 'NOT_ACTIVATED',
    reasons: failed.map((check) => `${check.name}: observed ${check.observed}, required ${check.required}`),
    thresholds,
  };
}

// --- response assembly -------------------------------------------------------

export interface KitchenLoadResponse {
  generatedAt: string;
  current: {
    pendingItems: number;
    preparingItems: number;
    activeOrders: number;
    workloadItems: number;
    capacityItems: number;
    loadPercent: number;
    pressure: ReturnType<typeof pressureFor>;
  };
  prediction: HorizonPrediction[];
  uncertainty: {
    level: UncertaintyLevel;
    method: string;
    horizonMinutes: number;
  };
  explanations: Explanation[];
  model: {
    version: string;
    source: string;
    mlStatus: MlStatus;
  };
  dataFreshness: {
    lastEventAt: string | null;
    ageSeconds: number | null;
  };
  notes: string[];
}

function observeStage<T>(stage: string, start: bigint, fn: () => Promise<T>): Promise<T> {
  return fn().finally(() => {
    kitchenPredictionDuration.observe(
      { stage },
      Number(process.hrtime.bigint() - start) / 1e9,
    );
  });
}

/**
 * GET /kitchen/load — full aggregate (current + prediction + explanation).
 *
 * Failure policy (never fake values):
 *  - current-state query fails → 503 PREDICTION_UNAVAILABLE (no payload);
 *  - arrival-history query fails → degrade to queue-drain-only prediction,
 *    count the fallback, and say so in `notes` + `uncertainty: UNAVAILABLE`.
 */
export async function getKitchenLoad(): Promise<KitchenLoadResponse> {
  const nowMs = Date.now();
  const notes: string[] = [];

  const snapshotStart = process.hrtime.bigint();
  let orders;
  try {
    orders = await observeStage('db_current_state', snapshotStart, listKitchenActiveOrders);
  } catch (err) {
    kitchenPredictionFallbacks.inc({ reason: 'current_state_query_failed' });
    throw err instanceof PredictionUnavailableError
      ? err
      : new PredictionUnavailableError();
  }
  const snapshot = computeActiveSnapshot(orders);

  const since = new Date(nowMs - env.KITCHEN_ARRIVAL_BUCKETS * env.KITCHEN_ARRIVAL_WINDOW_MIN * 60_000);
  let arrivalTimes: Date[] = [];
  let historyAvailable = true;
  const historyStart = process.hrtime.bigint();
  try {
    arrivalTimes = await observeStage('db_arrival_history', historyStart, () =>
      listDistinctArrivalTimes(since));
  } catch {
    historyAvailable = false;
    kitchenPredictionFallbacks.inc({ reason: 'arrival_history_query_failed' });
    notes.push(
      'Order arrival history could not be read — prediction reflects only the current kitchen pipeline draining.',
    );
  }

  let lastEventAt: Date | null = null;
  try {
    lastEventAt = await observeStage('db_last_event', process.hrtime.bigint(), getLastEventAt);
  } catch {
    notes.push('Data freshness could not be determined.');
  }

  const stats = buildArrivalStats(
    arrivalTimes,
    nowMs,
    env.KITCHEN_ARRIVAL_WINDOW_MIN,
    env.KITCHEN_ARRIVAL_BUCKETS,
    historyAvailable,
  );
  const avgItems = itemsPerOrder(snapshot, env.KITCHEN_AVG_ITEMS_PER_ORDER);
  const horizons = parseHorizons(env.KITCHEN_PREDICTION_HORIZONS_MIN);

  // Uncertainty is evaluated per horizon (√-scaled dispersion); the summary in
  // the response uses the FURTHEST horizon, the operationally most significant.
  const computeStart = process.hrtime.bigint();
  const furthest = horizons[horizons.length - 1] ?? 30;
  const furthestUncertainty = uncertaintyFor(stats, avgItems, furthest);
  const predictions = horizons.map((horizonMinutes) => {
    const perHorizon =
      horizonMinutes === furthest
        ? furthestUncertainty
        : uncertaintyFor(stats, avgItems, horizonMinutes);
    return predictHorizon(
      snapshot,
      env.KITCHEN_LOAD_CAPACITY,
      env.KITCHEN_SERVICE_TIME_MIN,
      horizonMinutes,
      stats,
      avgItems,
      perHorizon.sigmaItems,
    );
  });
  kitchenPredictionDuration.observe(
    { stage: 'compute' },
    Number(process.hrtime.bigint() - computeStart) / 1e9,
  );

  // parseHorizons is guaranteed non-empty, so the furthest horizon's
  // prediction exists in `predictions`; compute it explicitly for the typed
  // reference below (identical pure function of identical inputs).
  const furthestPrediction = predictHorizon(
    snapshot,
    env.KITCHEN_LOAD_CAPACITY,
    env.KITCHEN_SERVICE_TIME_MIN,
    furthest,
    stats,
    avgItems,
    furthestUncertainty.sigmaItems,
  );

  if (!avgItems.measured) {
    notes.push(
      `No active orders to measure average items per order from — using configured default ${env.KITCHEN_AVG_ITEMS_PER_ORDER}.`,
    );
  }
  if (stats.available && stats.distinctArrivals === 0) {
    notes.push(
      `No order arrivals observed in the last ${env.KITCHEN_ARRIVAL_BUCKETS * env.KITCHEN_ARRIVAL_WINDOW_MIN} minutes — expected new demand is 0.`,
    );
  }

  const explanations = buildExplanations({
    snapshot,
    stats,
    avgItems,
    predictions,
    furthestPrediction,
    furthestUncertainty,
    capacityItems: env.KITCHEN_LOAD_CAPACITY,
    serviceTimeMin: env.KITCHEN_SERVICE_TIME_MIN,
  });

  const currentLoadPercent = loadPercent(snapshot.workloadItems, env.KITCHEN_LOAD_CAPACITY);
  const ageSeconds = lastEventAt ? Math.max(0, Math.round((nowMs - lastEventAt.getTime()) / 1000)) : null;
  kitchenDataFreshness.set(ageSeconds ?? -1);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    current: {
      pendingItems: snapshot.pendingItems,
      preparingItems: snapshot.preparingItems,
      activeOrders: snapshot.activeOrders,
      workloadItems: snapshot.workloadItems,
      capacityItems: env.KITCHEN_LOAD_CAPACITY,
      loadPercent: currentLoadPercent,
      pressure: pressureFor(currentLoadPercent),
    },
    prediction: predictions,
    uncertainty: {
      level: furthestUncertainty.level,
      method: furthestUncertainty.method,
      horizonMinutes: furthest,
    },
    explanations,
    model: {
      version: BASELINE_MODEL_VERSION,
      source: PREDICTION_SOURCE,
      mlStatus: 'NOT_ACTIVATED',
    },
    dataFreshness: {
      lastEventAt: lastEventAt ? lastEventAt.toISOString() : null,
      ageSeconds,
    },
    notes,
  };
}

export interface KitchenModelResponse {
  modelVersion: string;
  activeModel: 'BASELINE';
  predictionSource: string;
  mlStatus: MlStatus;
  readiness: MlReadiness;
  config: {
    capacityItems: number;
    serviceTimeMin: number;
    arrivalWindowMin: number;
    arrivalBuckets: number;
    avgItemsPerOrderFallback: number;
    horizonsMinutes: number[];
  };
}

/** GET /kitchen/load/model — ADMIN-only model diagnostics (spec §33). */
export async function getKitchenModelStatus(): Promise<KitchenModelResponse> {
  let evidence: MlEvidence;
  try {
    evidence = await getMlEvidence();
  } catch {
    kitchenPredictionFallbacks.inc({ reason: 'ml_evidence_query_failed' });
    throw new PredictionUnavailableError('Model readiness evidence is currently unavailable');
  }
  return {
    modelVersion: BASELINE_MODEL_VERSION,
    activeModel: 'BASELINE',
    predictionSource: PREDICTION_SOURCE,
    mlStatus: 'NOT_ACTIVATED',
    readiness: evaluateMlReadiness(evidence),
    config: {
      capacityItems: env.KITCHEN_LOAD_CAPACITY,
      serviceTimeMin: env.KITCHEN_SERVICE_TIME_MIN,
      arrivalWindowMin: env.KITCHEN_ARRIVAL_WINDOW_MIN,
      arrivalBuckets: env.KITCHEN_ARRIVAL_BUCKETS,
      avgItemsPerOrderFallback: env.KITCHEN_AVG_ITEMS_PER_ORDER,
      horizonsMinutes: parseHorizons(env.KITCHEN_PREDICTION_HORIZONS_MIN),
    },
  };
}
