import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { orderFlowAlertsTotal } from '../metrics/index.js';
import { publish, subscribe } from '../services/event.service.js';
import { listActiveOrders, listLifecycleEvents } from '../repositories/order-flow.repository.js';
import {
  buildOrderFlow,
  thresholdsFromEnv,
  type FlowStage,
  type OrderFlow,
} from '../services/order-flow.service.js';

/**
 * Operational bottleneck alerts (Novelty 3 §24) through the EXISTING
 * notification system — no new provider. When an order's current stage is
 * classified DELAYED against the documented thresholds, a
 * `restaurant.order.flow_alert` domain event is published post-commit; the
 * Phase-11 dispatcher persists it as IN_APP rows for ADMIN+STAFF exactly like
 * every other event.
 *
 * Evaluation points (never continuous calculation, spec §16):
 *   - order lifecycle events (created / status changed),
 *   - a bounded 60 s sweep over the active board, because queue delay accrues
 *     silently and would otherwise never be re-examined between transitions.
 *
 * Duplicate suppression: one alert per (orderId, stage) per process — the
 * map is bounded (LRU-style eviction) so a long-running process cannot leak.
 * Restart may re-alert once; the feed is idempotent per eventId and the cost
 * is a single advisory row (documented limitation).
 */

const ALERTED_KEY_CAPACITY = 1000;
const alerted = new Map<string, true>();
const SWEEP_INTERVAL_MS = 60_000;

function rememberAlert(key: string): boolean {
  if (alerted.has(key)) return false;
  if (alerted.size >= ALERTED_KEY_CAPACITY) {
    const oldest = alerted.keys().next().value;
    if (oldest !== undefined) alerted.delete(oldest);
  }
  alerted.set(key, true);
  return true;
}

/** Pure alert decision — the current running stage, when it is classified DELAYED. */
export function decideAlert(flow: OrderFlow): { stage: FlowStage; elapsedSeconds: number } | null {
  const current = flow.stages.find((stage) => stage.isCurrent);
  if (!current || current.status !== 'DELAYED' || current.runningSeconds === null) return null;
  return { stage: current.stage, elapsedSeconds: current.runningSeconds };
}

async function evaluateOrder(
  order: { orderId: string; tableNumber: number; status: string },
  nowMs: number,
): Promise<void> {
  const events = await listLifecycleEvents([order.orderId]);
  const flow = buildOrderFlow({
    order,
    events,
    nowMs,
    thresholds: thresholdsFromEnv(),
    baseline: null, // alerts use the documented absolute thresholds (deterministic)
  });
  const decision = decideAlert(flow);
  if (!decision) return;

  const key = `${order.orderId}:${decision.stage as FlowStage}`;
  if (!rememberAlert(key)) return;

  const thresholdSeconds = thresholdsFromEnv()[decision.stage].delayedSec;
  await publish('restaurant.order.flow_alert', {
    orderId: order.orderId,
    tableNumber: order.tableNumber,
    stage: decision.stage,
    elapsedSeconds: decision.elapsedSeconds,
    thresholdSeconds,
  });
  orderFlowAlertsTotal.inc({ stage: decision.stage });
}

async function sweep(): Promise<void> {
  try {
    const orders = await listActiveOrders();
    const nowMs = Date.now();
    for (const order of orders) {
      await evaluateOrder(order, nowMs);
    }
  } catch (err) {
    logger.warn({ err }, 'order-flow alert sweep failed (advisory only)');
  }
}

let registered = false;

export function registerFlowAlerts(): void {
  if (registered) return;
  registered = true;
  if (!env.FLOW_ALERTS_ENABLED) {
    logger.info('order-flow alerts disabled (FLOW_ALERTS_ENABLED=false)');
    return;
  }

  const evaluateFromEvent = (payload: { orderId: string }): void => {
    void (async () => {
      const { findOrderStatus } = await import('../repositories/order-flow.repository.js');
      const order = await findOrderStatus(payload.orderId);
      if (!order || order.status === 'COMPLETED' || order.status === 'CANCELLED') return;
      await evaluateOrder(order, Date.now());
    })().catch((err: unknown) => {
      logger.warn({ err, orderId: payload.orderId }, 'order-flow alert evaluation failed (advisory only)');
    });
  };

  subscribe('restaurant.order.created', (event) => {
    if (event.eventType === 'restaurant.order.created') evaluateFromEvent(event.payload);
  });
  subscribe('restaurant.order.status_changed', (event) => {
    if (event.eventType === 'restaurant.order.status_changed') evaluateFromEvent(event.payload);
  });

  const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
  timer.unref?.(); // never keep the process (or the test run) alive for the sweep
  logger.info('order-flow alert evaluator registered (event-driven + 60s sweep)');
}

/** Test hook — clears the in-process dedup state. */
export function resetFlowAlertStateForTests(): void {
  alerted.clear();
}
