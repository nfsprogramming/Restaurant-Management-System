import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import {
  Counter,
  Gauge,
  Histogram,
  collectDefaultMetrics,
  register,
} from '@prometheus-io/client';
import { pingDatabase } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { DOMAIN_EVENT_TYPES, subscribe } from '../services/event.service.js';

/**
 * Prometheus metrics for the Restaurant Management System (Phase 19 §18).
 *
 * Exposed on GET /metrics (Prometheus scrapes the container directly over the
 * Docker network — the route is intentionally NOT proxied by Caddy, see
 * deploy/Caddyfile). Every metric here is backed by real instrumentation;
 * no synthetic values.
 *
 * Metric inventory:
 *   rms_http_requests_total            request count by method/route/status
 *   rms_http_request_duration_seconds  latency histogram (P50/P95/P99)
 *   rms_domain_events_total            domain event bus publishes by type
 *   rms_last_domain_event_seconds      realtime liveness (last event time)
 *   rms_db_up / rms_db_ping_seconds    DB reachability from the app's view
 *   rms_build_info                     release tag (deploy detection)
 *   process_… / nodejs_…              runtime defaults (CPU, RSS, heap,
 *                                      event-loop lag, GC, handles)
 */

// --- build / release identification ----------------------------------------
const RELEASE = env.SENTRY_RELEASE;

// --- default runtime metrics ------------------------------------------------
collectDefaultMetrics({ register });

// --- HTTP traffic -----------------------------------------------------------
export const httpRequestsTotal = new Counter({
  name: 'rms_http_requests_total',
  help: 'Total HTTP requests handled, by method, normalized route and status.',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [register],
});

export const httpRequestDuration = new Histogram({
  name: 'rms_http_request_duration_seconds',
  help: 'HTTP request duration in seconds, by method and normalized route.',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

// --- domain events / realtime ----------------------------------------------
export const domainEventsTotal = new Counter({
  name: 'rms_domain_events_total',
  help: 'Domain events published on the in-process event bus, by event type.',
  labelNames: ['type'] as const,
  registers: [register],
});

export const lastDomainEventSeconds = new Gauge({
  name: 'rms_last_domain_event_seconds',
  help: 'Unix timestamp of the most recent domain event (realtime liveness).',
  registers: [register],
});

// --- database ---------------------------------------------------------------
export const dbUp = new Gauge({
  name: 'rms_db_up',
  help: '1 when the database answered a ping during this scrape, else 0.',
  registers: [register],
});

export const dbPingSeconds = new Gauge({
  name: 'rms_db_ping_seconds',
  help: 'Duration of the database ping performed during this scrape.',
  registers: [register],
});

// --- kitchen load prediction (Novelty 2) ------------------------------------
export const kitchenPredictionDuration = new Histogram({
  name: 'rms_kitchen_prediction_duration_seconds',
  help: 'Kitchen load prediction computation duration, by stage (db_current_state, db_arrival_history, db_last_event, compute).',
  labelNames: ['stage'] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

/**
 * Counts prediction DEGRADATIONS, not model switches: a degraded prediction
 * is one that shipped with a stated limitation (failed arrival history →
 * queue-drain-only) or failed outright (503). There is never a silent
 * fallback to fabricated values, so every increment is auditable.
 */
export const kitchenPredictionFallbacks = new Counter({
  name: 'rms_kitchen_prediction_fallback_total',
  help: 'Prediction degradations or failures by reason.',
  labelNames: ['reason'] as const,
  registers: [register],
});

export const kitchenDataFreshness = new Gauge({
  name: 'rms_kitchen_data_freshness_seconds',
  help: 'Age in seconds of the newest domain event feeding kitchen predictions (-1 when none exist).',
  registers: [register],
});

// --- order flow intelligence (Novelty 3) ------------------------------------
export const orderFlowDuration = new Histogram({
  name: 'rms_order_flow_duration_seconds',
  help: 'Order flow computation duration, by stage (db_flow_history, db_flow_active, db_flow_kitchen, db_flow_events, db_flow_order).',
  labelNames: ['stage'] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

export const orderFlowAlertsTotal = new Counter({
  name: 'rms_order_flow_alerts_total',
  help: 'Operational bottleneck alerts published, by flow stage.',
  labelNames: ['stage'] as const,
  registers: [register],
});

// --- deployment -------------------------------------------------------------
export const buildInfo = new Gauge({
  name: 'rms_build_info',
  help: 'Build/release information; value is always 1.',
  labelNames: ['release', 'node_env'] as const,
  registers: [register],
});
buildInfo.set({ release: RELEASE, node_env: env.NODE_ENV }, 1);

// Subscribe to the domain bus once (mirrors the dispatcher's idempotency guard
// so repeated createApp() calls in tests never double-count).
let eventsRegistered = false;
export function registerEventMetrics(): void {
  if (eventsRegistered) return;
  eventsRegistered = true;
  for (const type of DOMAIN_EVENT_TYPES) {
    subscribe(type, (event) => {
      domainEventsTotal.inc({ type: event.eventType });
      lastDomainEventSeconds.set(Date.now() / 1000);
    });
  }
}

// --- helpers ----------------------------------------------------------------
const UUID_RE = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const NUMERIC_RE = /\/\d+(?=\/|$)/g;
const TOKEN_RE = /\/[A-Za-z0-9_-]{16,}/g; // order codes / long opaque ids

/**
 * High-cardinality guard: routes are labelled by their Express route pattern
 * when available, otherwise by a path with IDs collapsed to placeholders.
 * Unbounded label sets would blow up Prometheus cardinality.
 */
export function normalizeRoute(req: Request): string {
  const route = (req as unknown as { route?: { path?: string } }).route?.path;
  if (typeof route === 'string') {
    const base = req.baseUrl ?? '';
    const joined = `${base}${route === '/' ? '' : route}`;
    return joined.length > 0 ? joined : '/';
  }
  return (
    req.path
      .replace(UUID_RE, '/:uuid')
      .replace(NUMERIC_RE, '/:id')
      .replace(TOKEN_RE, '/:key') || '/'
  );
}

/**
 * Records request count + duration for every response.
 * GET /metrics is excluded so the 15s scrape cadence never dominates the
 * traffic metrics of a low-volume restaurant API.
 */
export const metricsMiddleware: RequestHandler = (req, res, next) => {
  if (req.path === '/metrics') {
    next();
    return;
  }
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = normalizeRoute(req);
    const status = String(res.statusCode);
    const labels = { method: req.method, route, status };
    httpRequestsTotal.inc(labels);
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    httpRequestDuration.observe(labels, seconds);
  });
  next();
};

function isMetricsAuthorized(req: Request): boolean {
  if (!env.METRICS_TOKEN) return env.NODE_ENV !== 'production';
  const header = req.header('authorization') ?? '';
  if (!/^Bearer\s+/i.test(header)) return false;
  const provided = Buffer.from(header.replace(/^Bearer\s+/i, '').trim());
  const expected = Buffer.from(env.METRICS_TOKEN);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * GET /metrics — performs a bounded DB ping so dashboards can show database
 * reachability from the application's perspective. In production, requires
 * METRICS_TOKEN (returns 404 otherwise so public hosts never leak metrics).
 */
export const metricsHandler: RequestHandler = async (req: Request, res: Response) => {
  if (!isMetricsAuthorized(req)) {
    res.status(404).end();
    return;
  }
  const start = process.hrtime.bigint();
  let up: number;
  try {
    up = (await pingDatabase(1500)) ? 1 : 0;
  } catch {
    up = 0;
  }
  dbUp.set(up);
  dbPingSeconds.set(Number(process.hrtime.bigint() - start) / 1e9);

  res.setHeader('Content-Type', register.contentType);
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.end(await register.metrics());
  } catch (err) {
    logger.error({ err }, 'metrics scrape failed');
    res.status(500).end('Internal server error');
  }
};
