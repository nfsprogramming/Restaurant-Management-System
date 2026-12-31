import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  getHistoricalStageStats,
  listActiveOrders,
  listLifecycleEvents,
  findOrderStatus,
  type LifecycleEventRow,
  type StageStatsRow,
} from '../repositories/order-flow.repository.js';
import { listKitchenActiveOrders } from '../repositories/kitchen-load.repository.js';
import { FlowUnavailableError, NotFoundError } from '../errors/AppError.js';
import { orderFlowDuration, kitchenPredictionFallbacks } from '../metrics/index.js';
import { computeActiveSnapshot, type KitchenActiveSnapshot } from './kitchen-load.service.js';
import * as kitchenPredictionService from './kitchen-prediction.service.js';

/**
 * ORDER FLOW INTELLIGENCE (Novelty 3) — deterministic stage-duration and
 * bottleneck engine over the ACTUAL recorded lifecycle.
 *
 * The lifecycle timestamps come exclusively from the Phase-11 domain events
 * (docs/novelty-3/01-ORDER-FLOW-AUDIT.md): ORDER_CREATED (creation instant),
 * ORDER_STATUS_CHANGED transitions and PAYMENT_SUCCESS. Nothing is inferred
 * from an updatedAt (none exists); a stage without both endpoints is
 * NOT_AVAILABLE and is never substituted with zero.
 *
 * The stages are the system's real workflow — there is no separate
 * "kitchen received"/"accepted" event (order creation IS acceptance here) and
 * no billing timestamp (the bill is computed on read, never stored), so the
 * final stage is the combined SETTLEMENT (served → paid). Bottleneck
 * categories are derived from those stages, not hardcoded from the spec.
 */

export const FLOW_STAGES = ['queue', 'preparation', 'serving', 'settlement'] as const;
export type FlowStage = (typeof FLOW_STAGES)[number];

export type StageStatus = 'NORMAL' | 'ELEVATED' | 'DELAYED' | 'NOT_AVAILABLE';

export type TimelineNode =
  | 'CREATED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'PAID'
  | 'CANCELLED';

export interface FlowThresholds {
  queue: { elevatedSec: number; delayedSec: number };
  preparation: { elevatedSec: number; delayedSec: number };
  serving: { elevatedSec: number; delayedSec: number };
  settlement: { elevatedSec: number; delayedSec: number };
}

export function thresholdsFromEnv(): FlowThresholds {
  return {
    queue: {
      elevatedSec: env.FLOW_QUEUE_ELEVATED_MIN * 60,
      delayedSec: env.FLOW_QUEUE_DELAYED_MIN * 60,
    },
    preparation: {
      elevatedSec: env.FLOW_PREPARATION_ELEVATED_MIN * 60,
      delayedSec: env.FLOW_PREPARATION_DELAYED_MIN * 60,
    },
    serving: {
      elevatedSec: env.FLOW_SERVING_ELEVATED_MIN * 60,
      delayedSec: env.FLOW_SERVING_DELAYED_MIN * 60,
    },
    settlement: {
      elevatedSec: env.FLOW_SETTLEMENT_ELEVATED_MIN * 60,
      delayedSec: env.FLOW_SETTLEMENT_DELAYED_MIN * 60,
    },
  };
}

// --- lifecycle extraction ----------------------------------------------------

export interface LifecycleTimestamps {
  createdAt: Date | null;
  preparingAt: Date | null;
  readyAt: Date | null;
  servedAt: Date | null;
  completedAt: Date | null;
  paidAt: Date | null;
  cancelledAt: Date | null;
  /** (type,from,to) pairs seen with more than one distinct eventId. */
  duplicateTransitions: number;
  /** Chronology violations — reported, never silently repaired (spec §32). */
  invalidOrderings: string[];
}

/**
 * Deduplicates the per-recipient event fan-out: the EARLIEST event per
 * (type, from, to) is the transition instant — later duplicates carry no new
 * information and are counted for the data-quality report.
 */
export function extractLifecycle(events: LifecycleEventRow[]): LifecycleTimestamps {
  const first = new Map<string, Date>();
  const seen = new Map<string, number>();
  for (const event of events) {
    const key = `${event.type}|${event.from ?? ''}|${event.to ?? ''}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    const current = first.get(key);
    if (!current || event.createdAt.getTime() < current.getTime()) {
      first.set(key, event.createdAt);
    }
  }
  const at = (key: string): Date | null => first.get(key) ?? null;
  // Terminal-target transitions are keyed by their `to` alone: real
  // ORDER_STATUS_CHANGED payloads carry the actual source status (e.g.
  // PREPARING→READY), and the state machine guarantees a single path into
  // each target, so "earliest event with to=X" is exactly the transition
  // instant regardless of the recorded `from`.
  const earliestTo = (type: string, to: string): Date | null => {
    let found: Date | null = null;
    for (const event of events) {
      if (event.type !== type || event.to !== to) continue;
      if (!found || event.createdAt.getTime() < found.getTime()) found = event.createdAt;
    }
    return found;
  };

  const timestamps: LifecycleTimestamps = {
    createdAt: at('ORDER_CREATED||'),
    preparingAt: at('ORDER_STATUS_CHANGED|PENDING|PREPARING'),
    readyAt: earliestTo('ORDER_STATUS_CHANGED', 'READY'),
    servedAt: earliestTo('ORDER_STATUS_CHANGED', 'SERVED'),
    completedAt: earliestTo('ORDER_STATUS_CHANGED', 'COMPLETED'),
    paidAt: at('PAYMENT_SUCCESS||'),
    cancelledAt: earliestTo('ORDER_STATUS_CHANGED', 'CANCELLED'),
    duplicateTransitions: [...seen.values()].filter((count) => count > 1).length,
    invalidOrderings: [],
  };

  // Chronology validation — flagged as invalid data, never "fixed" (spec §32).
  const ordered: Array<[string, Date | null, Date | null]> = [
    ['created<prepared', timestamps.createdAt, timestamps.preparingAt],
    ['prepared<ready', timestamps.preparingAt, timestamps.readyAt],
    ['ready<served', timestamps.readyAt, timestamps.servedAt],
    ['served<paid', timestamps.servedAt, timestamps.paidAt],
  ];
  for (const [label, start, end] of ordered) {
    if (start && end && end.getTime() < start.getTime()) {
      timestamps.invalidOrderings.push(label);
    }
  }
  return timestamps;
}

/** True stage durations from the real workflow (stage → [start, end] pairs). */
function stageWindows(timestamps: LifecycleTimestamps): Record<FlowStage, { start: Date | null; end: Date | null }> {
  const earliest = (...candidates: Array<Date | null>): Date | null => {
    const valid = candidates.filter((value): value is Date => value instanceof Date);
    if (valid.length === 0) return null;
    return valid.reduce((min, value) => (value.getTime() < min.getTime() ? value : min));
  };
  return {
    // Cancellation ends whatever stage is running (state machine guarantees
    // CANCELLED is terminal, so the earliest of the natural end/cancel wins).
    queue: { start: timestamps.createdAt, end: earliest(timestamps.preparingAt, timestamps.cancelledAt) },
    preparation: { start: timestamps.preparingAt, end: earliest(timestamps.readyAt, timestamps.cancelledAt) },
    serving: { start: timestamps.readyAt, end: earliest(timestamps.servedAt, timestamps.cancelledAt) },
    settlement: { start: timestamps.servedAt, end: earliest(timestamps.paidAt, timestamps.cancelledAt) },
  };
}

// --- historical baseline -----------------------------------------------------

export interface StageBaseline {
  stage: FlowStage;
  samples: number;
  medianSeconds: number | null;
  p75Seconds: number | null;
  p90Seconds: number | null;
  eligible: boolean;
}

export interface HistoricalBaseline {
  /** Per-stage percentile comparison is available only for eligible stages. */
  stages: Record<FlowStage, StageBaseline>;
  availableStages: FlowStage[];
  distribution: { stage: FlowStage; count: number; share: number }[] | null;
  quality: {
    ordersWithEvents: number;
    ordersTerminal: number;
    chainsFull: number;
    invalidSequenceOrders: number;
    duplicateTransitionOrders: number;
  };
  gate: {
    minSamples: number;
    minMedianSeconds: number;
    reasons: string[];
  };
}

function num(value: bigint | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

export function evaluateBaseline(raw: {
  stats: StageStatsRow[];
  quality: {
    orders_with_events: bigint | number;
    orders_terminal: bigint | number;
    chains_full: bigint | number;
    invalid_sequence_orders: bigint | number;
    duplicate_transition_orders: bigint | number;
  };
  distribution: { stage: string; count: bigint | number }[];
}): HistoricalBaseline {
  const reasons: string[] = [];
  const stages = {} as Record<FlowStage, StageBaseline>;
  for (const stage of FLOW_STAGES) {
    const row = raw.stats.find((entry) => entry.stage === stage);
    const samples = num(row?.samples);
    const median = row?.median_seconds === null || row?.median_seconds === undefined ? null : Number(row.median_seconds);
    const p75 = row?.p75_seconds === null || row?.p75_seconds === undefined ? null : Number(row.p75_seconds);
    const p90 = row?.p90_seconds === null || row?.p90_seconds === undefined ? null : Number(row.p90_seconds);
    const eligible = samples >= env.FLOW_HISTORY_MIN_SAMPLES
      && median !== null
      && median >= env.FLOW_HISTORY_MIN_MEDIAN_SECONDS;
    if (!eligible) {
      reasons.push(
        `${stage}: ${samples} valid samples (median ${median === null ? 'n/a' : `${median.toFixed(1)}s`}) — requires ≥${env.FLOW_HISTORY_MIN_SAMPLES} samples with median ≥${env.FLOW_HISTORY_MIN_MEDIAN_SECONDS}s`,
      );
    }
    stages[stage] = { stage, samples, medianSeconds: median, p75Seconds: p75, p90Seconds: p90, eligible };
  }

  const distributionTotal = raw.distribution.reduce((sum, entry) => sum + num(entry.count), 0);
  const distribution =
    distributionTotal >= env.FLOW_HISTORY_MIN_SAMPLES
      ? raw.distribution.map((entry) => ({
          stage: entry.stage as FlowStage,
          count: num(entry.count),
          share: distributionTotal > 0 ? num(entry.count) / distributionTotal : 0,
        }))
      : null;
  if (distribution === null) {
    reasons.push(
      `bottleneck distribution: ${distributionTotal} orders with a determinable dominant stage — requires ≥${env.FLOW_HISTORY_MIN_SAMPLES}`,
    );
  }

  return {
    stages,
    availableStages: FLOW_STAGES.filter((stage) => stages[stage].eligible),
    distribution,
    quality: {
      ordersWithEvents: num(raw.quality.orders_with_events),
      ordersTerminal: num(raw.quality.orders_terminal),
      chainsFull: num(raw.quality.chains_full),
      invalidSequenceOrders: num(raw.quality.invalid_sequence_orders),
      duplicateTransitionOrders: num(raw.quality.duplicate_transition_orders),
    },
    gate: {
      minSamples: env.FLOW_HISTORY_MIN_SAMPLES,
      minMedianSeconds: env.FLOW_HISTORY_MIN_MEDIAN_SECONDS,
      reasons,
    },
  };
}

// --- per-order flow model ----------------------------------------------------

export interface StageView {
  stage: FlowStage;
  startedAt: string | null;
  endedAt: string | null;
  /** Completed-stage duration; null when the stage has not (validly) finished. */
  durationSeconds: number | null;
  /** Live elapsed for the CURRENT stage of a non-terminal order. */
  runningSeconds: number | null;
  status: StageStatus;
  basis: 'PERCENTILE' | 'THRESHOLD' | null;
  isCurrent: boolean;
}

export interface FlowExplanation {
  feature: string;
  text: string;
}

export interface PrimaryBottleneck {
  stage: FlowStage;
  seconds: number;
  status: Exclude<StageStatus, 'NOT_AVAILABLE'>;
  basis: 'PERCENTILE' | 'THRESHOLD' | 'LARGEST_RECORDED';
}

export interface OrderFlow {
  orderId: string;
  tableNumber: number;
  status: string;
  isTerminal: boolean;
  /** Instant the analysis was computed — the anchor for client-side live timers. */
  generatedAt: string;
  timeline: { node: TimelineNode; at: string | null }[];
  stages: StageView[];
  totalDurationSeconds: number | null;
  primaryBottleneck: PrimaryBottleneck | null;
  explanations: FlowExplanation[];
  dataQualityFlags: string[];
}

const CURRENT_STAGE_BY_STATUS: Partial<Record<string, FlowStage>> = {
  PENDING: 'queue',
  PREPARING: 'preparation',
  READY: 'serving',
  SERVED: 'settlement',
};

function classify(
  seconds: number,
  stage: FlowStage,
  thresholds: FlowThresholds,
  baseline: HistoricalBaseline | null,
): { status: 'NORMAL' | 'ELEVATED' | 'DELAYED'; basis: 'PERCENTILE' | 'THRESHOLD' } {
  const stageBaseline = baseline?.stages[stage];
  if (stageBaseline?.eligible && stageBaseline.p75Seconds !== null && stageBaseline.p90Seconds !== null) {
    if (seconds >= stageBaseline.p90Seconds) return { status: 'DELAYED', basis: 'PERCENTILE' };
    if (seconds >= stageBaseline.p75Seconds) return { status: 'ELEVATED', basis: 'PERCENTILE' };
    return { status: 'NORMAL', basis: 'PERCENTILE' };
  }
  const limit = thresholds[stage];
  if (seconds >= limit.delayedSec) return { status: 'DELAYED', basis: 'THRESHOLD' };
  if (seconds >= limit.elevatedSec) return { status: 'ELEVATED', basis: 'THRESHOLD' };
  return { status: 'NORMAL', basis: 'THRESHOLD' };
}

export function buildOrderFlow(input: {
  order: { orderId: string; tableNumber: number; status: string };
  events: LifecycleEventRow[];
  nowMs: number;
  thresholds: FlowThresholds;
  baseline: HistoricalBaseline | null;
  kitchenSnapshot?: KitchenActiveSnapshot;
}): OrderFlow {
  const { order, events, nowMs, thresholds, baseline, kitchenSnapshot } = input;
  const lifecycle = extractLifecycle(events);
  const windows = stageWindows(lifecycle);
  const currentStage = CURRENT_STAGE_BY_STATUS[order.status] ?? null;
  const flags: string[] = [];
  if (lifecycle.duplicateTransitions > 0) {
    flags.push(`${lifecycle.duplicateTransitions} duplicate transition event(s) — earliest instance used`);
  }
  for (const violation of lifecycle.invalidOrderings) {
    flags.push(`invalid chronology (${violation}) — affected durations are reported as NOT_AVAILABLE`);
  }

  const stages: StageView[] = FLOW_STAGES.map((stage) => {
    const window = windows[stage];
    const isCurrent = order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && stage === currentStage;
    const startedAt = window.start;
    let endedAt = window.end;
    let durationSeconds: number | null = null;
    let runningSeconds: number | null = null;

    if (startedAt && endedAt) {
      if (endedAt.getTime() < startedAt.getTime()) {
        // Invalid data — report NOT_AVAILABLE, never a negative duration.
        flags.push(`stage ${stage}: end before start — duration withheld`);
        durationSeconds = null;
      } else {
        durationSeconds = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
      }
    }
    if (isCurrent && startedAt) {
      runningSeconds = Math.max(0, Math.round((nowMs - startedAt.getTime()) / 1000));
      // A running stage has no end yet.
      endedAt = null;
      durationSeconds = null;
    }

    const seconds = isCurrent ? runningSeconds : durationSeconds;
    let status: StageStatus = 'NOT_AVAILABLE';
    let basis: 'PERCENTILE' | 'THRESHOLD' | null = null;
    if (seconds !== null) {
      const verdict = classify(seconds, stage, thresholds, baseline);
      status = verdict.status;
      basis = verdict.basis;
    }

    return {
      stage,
      startedAt: startedAt ? startedAt.toISOString() : null,
      endedAt: endedAt ? endedAt.toISOString() : null,
      durationSeconds,
      runningSeconds,
      status,
      basis,
      isCurrent,
    };
  });

  // Total lifecycle duration — only from real creation/terminal instants.
  const terminalAt = lifecycle.paidAt ?? lifecycle.completedAt ?? lifecycle.cancelledAt;
  const totalDurationSeconds =
    lifecycle.createdAt && terminalAt && terminalAt >= lifecycle.createdAt
      ? Math.round((terminalAt.getTime() - lifecycle.createdAt.getTime()) / 1000)
      : null;
  if (terminalAt && lifecycle.createdAt && terminalAt < lifecycle.createdAt) {
    flags.push('invalid chronology (terminal before creation) — total duration withheld');
  }

  // Primary bottleneck: the largest DELAYED stage, else the largest ELEVATED
  // stage, else — observationally — the largest recorded stage duration.
  let primaryBottleneck: PrimaryBottleneck | null = null;
  const candidates = stages
    .filter((stage) => stage.durationSeconds !== null || stage.runningSeconds !== null)
    .map((stage) => ({
      stage: stage.stage,
      seconds: (stage.durationSeconds ?? stage.runningSeconds) as number,
      status: stage.status as PrimaryBottleneck['status'],
      basis: stage.basis,
    }));
  const pickLargest = (filter: (candidate: { status: string }) => boolean) =>
    candidates.filter(filter).sort((a, b) => b.seconds - a.seconds)[0] ?? null;
  const delayed = pickLargest((candidate) => candidate.status === 'DELAYED');
  const elevated = pickLargest((candidate) => candidate.status === 'ELEVATED');
  const largest = pickLargest(() => true);
  const chosen =
    delayed ?? elevated ?? (largest ? { ...largest, status: largest.status as PrimaryBottleneck['status'] } : null);
  if (chosen) {
    primaryBottleneck = {
      stage: chosen.stage,
      seconds: chosen.seconds,
      status: chosen.status,
      // A NORMAL stage carries no threshold/percentile signal — naming the
      // largest recorded stage is the observational fallback (spec §15).
      basis: chosen.status === 'NORMAL' ? 'LARGEST_RECORDED' : (chosen.basis ?? 'LARGEST_RECORDED'),
    };
  }

  const explanations = buildFlowExplanations({
    order,
    stages,
    primaryBottleneck,
    totalDurationSeconds,
    baseline,
    thresholds,
    kitchenSnapshot,
    flags,
  });

  const timeline: { node: TimelineNode; at: string | null }[] = [
    { node: 'CREATED', at: lifecycle.createdAt?.toISOString() ?? null },
    { node: 'PREPARING', at: lifecycle.preparingAt?.toISOString() ?? null },
    { node: 'READY', at: lifecycle.readyAt?.toISOString() ?? null },
    { node: 'SERVED', at: lifecycle.servedAt?.toISOString() ?? null },
    { node: 'COMPLETED', at: lifecycle.completedAt?.toISOString() ?? null },
    { node: 'PAID', at: lifecycle.paidAt?.toISOString() ?? null },
    { node: 'CANCELLED', at: lifecycle.cancelledAt?.toISOString() ?? null },
  ];

  return {
    orderId: order.orderId,
    tableNumber: order.tableNumber,
    status: order.status,
    isTerminal: order.status === 'COMPLETED' || order.status === 'CANCELLED',
    generatedAt: new Date(nowMs).toISOString(),
    timeline,
    stages,
    totalDurationSeconds,
    primaryBottleneck,
    explanations,
    dataQualityFlags: flags,
  };
}

// --- explanation engine (deterministic, observational) ------------------------

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes === 0) return `${rest}s`;
  return `${minutes}m ${String(rest).padStart(2, '0')}s`;
}

const STAGE_LABELS: Record<FlowStage, string> = {
  queue: 'Kitchen queue',
  preparation: 'Preparation',
  serving: 'Serving',
  settlement: 'Settlement (bill + payment)',
};

export function buildFlowExplanations(input: {
  order: { orderId: string };
  stages: StageView[];
  primaryBottleneck: PrimaryBottleneck | null;
  totalDurationSeconds: number | null;
  baseline: HistoricalBaseline | null;
  thresholds: FlowThresholds;
  kitchenSnapshot?: KitchenActiveSnapshot;
  flags: string[];
}): FlowExplanation[] {
  const explanations: FlowExplanation[] = [];
  const { primaryBottleneck, baseline, thresholds, kitchenSnapshot } = input;

  for (const flag of input.flags) {
    explanations.push({ feature: 'data_quality', text: `Data-quality notice: ${flag}.` });
  }

  if (primaryBottleneck) {
    const stage = input.stages.find((entry) => entry.stage === primaryBottleneck.stage);
    const running = stage?.isCurrent ?? false;
    const label = STAGE_LABELS[primaryBottleneck.stage];
    const kind = running ? 'has been running for' : 'took';
    explanations.push({
      feature: 'primary_bottleneck',
      text: `The largest recorded delay occurred during ${label.toLowerCase()}: ${kind} ${formatDuration(primaryBottleneck.seconds)}${
        running ? ' so far' : ''
      }.`,
    });

    const stageBaseline = baseline?.stages[primaryBottleneck.stage];
    if (stageBaseline?.eligible && stageBaseline.medianSeconds !== null && stageBaseline.p75Seconds !== null) {
      const p90 = stageBaseline.p90Seconds;
      explanations.push({
        feature: 'historical_comparison',
        text: `Compared with recorded orders: median ${formatDuration(stageBaseline.medianSeconds)}, P75 ${formatDuration(
          stageBaseline.p75Seconds,
        )}${p90 === null ? '' : `, P90 ${formatDuration(p90)}`}. This order is above the historical P75.`,
      });
    } else {
      const limit = thresholds[primaryBottleneck.stage];
      const delayedMin = Math.round(limit.delayedSec / 60);
      const elevatedMin = Math.round(limit.elevatedSec / 60);
      explanations.push({
        feature: 'threshold_comparison',
        text: `Compared with the documented operational thresholds for this stage (elevated above ${elevatedMin} min, delayed above ${delayedMin} min): the stage is ${primaryBottleneck.status.toLowerCase()}.`,
      });
    }
  } else {
    explanations.push({
      feature: 'no_bottleneck',
      text: 'No stage duration is available yet — the flow analysis fills in as lifecycle events are recorded.',
    });
  }

  if (
    kitchenSnapshot
    && (primaryBottleneck?.stage === 'queue' || primaryBottleneck?.stage === 'preparation')
  ) {
    explanations.push({
      feature: 'kitchen_context',
      text: `Current kitchen queue: ${kitchenSnapshot.workloadItems} item(s) across ${kitchenSnapshot.activeOrders} active order(s).`,
    });
  }

  if (input.totalDurationSeconds !== null) {
    explanations.push({
      feature: 'total_duration',
      text: `Total recorded lifecycle so far: ${formatDuration(input.totalDurationSeconds)} from creation to the latest terminal/instant event.`,
    });
  }

  return explanations;
}

// --- assembly ----------------------------------------------------------------

function observeStage<T>(stage: string, start: bigint, fn: () => Promise<T>): Promise<T> {
  return fn().finally(() => {
    orderFlowDuration.observe({ stage }, Number(process.hrtime.bigint() - start) / 1e9);
  });
}

export interface FlowSummaryResponse {
  generatedAt: string;
  counts: {
    active: number;
    delayed: number;
    elevated: number;
    byStage: Record<FlowStage, number>;
  };
  activeOrders: OrderFlow[];
  historical: {
    available: boolean;
    gate: HistoricalBaseline['gate'];
    quality: HistoricalBaseline['quality'];
    stages: HistoricalBaseline['stages'];
    distribution: HistoricalBaseline['distribution'];
  };
  config: { thresholds: FlowThresholds };
}

export interface FlowSummaryQuery {
  status?: string;
  stage?: string;
  minSeconds?: number;
}

export async function getFlowSummary(query: FlowSummaryQuery = {}): Promise<FlowSummaryResponse> {
  const nowMs = Date.now();
  const thresholds = thresholdsFromEnv();

  let baseline: HistoricalBaseline | null = null;
  let activeRows: Awaited<ReturnType<typeof listActiveOrders>> = [];
  let kitchenSnapshot: KitchenActiveSnapshot | undefined;
  try {
    const historyStart = process.hrtime.bigint();
    baseline = await observeStage('db_flow_history', historyStart, getHistoricalStageStats).then(evaluateBaseline);
  } catch (err) {
    logger.warn({ err }, 'order-flow historical statistics query failed — baseline degraded');
    kitchenPredictionFallbacks.inc({ reason: 'flow_history_query_failed' });
    baseline = null;
  }
  try {
    activeRows = await observeStage('db_flow_active', process.hrtime.bigint(), listActiveOrders);
  } catch {
    kitchenPredictionFallbacks.inc({ reason: 'flow_active_query_failed' });
    throw new FlowUnavailableError();
  }
  try {
    kitchenSnapshot = computeActiveSnapshot(
      await observeStage('db_flow_kitchen', process.hrtime.bigint(), listKitchenActiveOrders),
    );
  } catch {
    kitchenSnapshot = undefined; // context feature only — never blocks the summary
  }

  const eventsByOrder = new Map<string, LifecycleEventRow[]>();
  if (activeRows.length > 0) {
    const events = await observeStage('db_flow_events', process.hrtime.bigint(), () =>
      listLifecycleEvents(activeRows.map((row) => row.orderId)));
    for (const event of events) {
      const list = eventsByOrder.get(event.orderId);
      if (list) list.push(event);
      else eventsByOrder.set(event.orderId, [event]);
    }
  }

  const activeOrders = activeRows.map((row) =>
    buildOrderFlow({
      order: row,
      events: eventsByOrder.get(row.orderId) ?? [],
      nowMs,
      thresholds,
      baseline,
      kitchenSnapshot,
    }),
  );

  const filtered = activeOrders.filter((flow) => {
    if (query.status && flow.status !== query.status) return false;
    if (query.stage && flow.primaryBottleneck?.stage !== query.stage) return false;
    if (query.minSeconds !== undefined) {
      const seconds = flow.primaryBottleneck
        ? flow.primaryBottleneck.seconds
        : (flow.stages.find((stage) => stage.isCurrent)?.runningSeconds ?? 0);
      if (seconds < query.minSeconds) return false;
    }
    return true;
  });

  const counts: FlowSummaryResponse['counts'] = {
    active: activeOrders.length,
    delayed: activeOrders.filter((flow) => flow.primaryBottleneck?.status === 'DELAYED').length,
    elevated: activeOrders.filter((flow) => flow.primaryBottleneck?.status === 'ELEVATED').length,
    byStage: { queue: 0, preparation: 0, serving: 0, settlement: 0 },
  };
  for (const flow of activeOrders) {
    if (flow.primaryBottleneck) counts.byStage[flow.primaryBottleneck.stage] += 1;
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    counts,
    activeOrders: filtered,
    historical: baseline
      ? {
          available: baseline.availableStages.length > 0 || baseline.distribution !== null,
          gate: baseline.gate,
          quality: baseline.quality,
          stages: baseline.stages,
          distribution: baseline.distribution,
        }
      : {
          available: false,
          gate: {
            minSamples: env.FLOW_HISTORY_MIN_SAMPLES,
            minMedianSeconds: env.FLOW_HISTORY_MIN_MEDIAN_SECONDS,
            reasons: ['historical statistics unavailable (history query failed)'],
          },
          quality: {
            ordersWithEvents: 0,
            ordersTerminal: 0,
            chainsFull: 0,
            invalidSequenceOrders: 0,
            duplicateTransitionOrders: 0,
          },
          stages: {} as HistoricalBaseline['stages'],
          distribution: null,
        },
    config: { thresholds },
  };
}

export async function getOrderFlow(orderId: string): Promise<OrderFlow> {
  const nowMs = Date.now();
  const thresholds = thresholdsFromEnv();
  const order = await findOrderStatus(orderId);
  if (!order) throw new NotFoundError('Order');

  const [events, kitchenRows] = await Promise.all([
    listLifecycleEvents([orderId]),
    listKitchenActiveOrders(),
  ]);
  const baseline = await getHistoricalStageStats()
    .then(evaluateBaseline)
    .catch(() => null);

  return buildOrderFlow({
    order,
    events,
    nowMs,
    thresholds,
    baseline,
    kitchenSnapshot: computeActiveSnapshot(kitchenRows),
  });
}

/** Re-export for the flow page's Novelty-2 tie-in (separate signals, §23). */
export const getKitchenLoadPrediction = kitchenPredictionService.getKitchenLoad;
