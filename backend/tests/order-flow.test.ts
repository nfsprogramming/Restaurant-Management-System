import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import type { LifecycleEventRow, StageStatsRow } from '../src/repositories/order-flow.repository.js';
import { decideAlert } from '../src/notifications/flow-alerts.js';
import {
  buildOrderFlow,
  evaluateBaseline,
  extractLifecycle,
  thresholdsFromEnv,
  type HistoricalBaseline,
} from '../src/services/order-flow.service.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — order flow API tests SKIPPED');
}

const app = createApp();
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

// --- fixtures (pure) ------------------------------------------------------------

const T0 = Date.parse('2026-10-03T18:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000);

function event(
  orderId: string,
  type: LifecycleEventRow['type'],
  seconds: number,
  extra: { from?: string; to?: string } = {},
): LifecycleEventRow {
  return {
    orderId,
    type,
    from: extra.from ?? null,
    to: extra.to ?? null,
    createdAt: at(seconds),
  };
}

/** The system's REAL lifecycle: created → preparing → ready → served → paid. */
function fullChain(orderId: string): LifecycleEventRow[] {
  return [
    event(orderId, 'ORDER_CREATED', 0),
    event(orderId, 'ORDER_STATUS_CHANGED', 522, { from: 'PENDING', to: 'PREPARING' }), // queue 8m42s
    event(orderId, 'ORDER_STATUS_CHANGED', 893, { from: 'PREPARING', to: 'READY' }), // prep 6m11s
    event(orderId, 'ORDER_STATUS_CHANGED', 973, { to: 'SERVED' }), // serving 1m20s
    event(orderId, 'PAYMENT_SUCCESS', 1061), // settlement 1m28s
  ];
}

const order = { orderId: 'ORD104', tableNumber: 4, status: 'COMPLETED' };
const normalThresholds = {
  queue: { elevatedSec: 600, delayedSec: 1200 },
  preparation: { elevatedSec: 600, delayedSec: 1200 },
  serving: { elevatedSec: 600, delayedSec: 1200 },
  settlement: { elevatedSec: 600, delayedSec: 1200 },
};

describe('lifecycle extraction (pure)', () => {
  it('maps the recorded events to the real lifecycle instants', () => {
    const lifecycle = extractLifecycle(fullChain('ORD104'));
    expect(lifecycle.createdAt).toEqual(at(0));
    expect(lifecycle.preparingAt).toEqual(at(522));
    expect(lifecycle.readyAt).toEqual(at(893));
    expect(lifecycle.servedAt).toEqual(at(973));
    expect(lifecycle.paidAt).toEqual(at(1061));
    expect(lifecycle.duplicateTransitions).toBe(0);
    expect(lifecycle.invalidOrderings).toEqual([]);
  });

  it('deduplicates the per-recipient fan-out using the earliest event', () => {
    const events = [
      event('ORD1', 'ORDER_CREATED', 10),
      event('ORD1', 'ORDER_CREATED', 10), // duplicate fan-out row (same instant)
      event('ORD1', 'ORDER_STATUS_CHANGED', 70, { from: 'PENDING', to: 'PREPARING' }),
      event('ORD1', 'ORDER_STATUS_CHANGED', 90, { from: 'PENDING', to: 'PREPARING' }), // duplicate transition
    ];
    const lifecycle = extractLifecycle(events);
    expect(lifecycle.createdAt).toEqual(at(10));
    expect(lifecycle.preparingAt).toEqual(at(70)); // earliest wins — never an average, never a later replay
    expect(lifecycle.duplicateTransitions).toBe(2); // created ×2 and preparing ×2
  });

  it('flags impossible chronology as invalid data (never silently fixed)', () => {
    const lifecycle = extractLifecycle([
      event('ORD2', 'ORDER_CREATED', 100),
      event('ORD2', 'ORDER_STATUS_CHANGED', 50, { from: 'PENDING', to: 'PREPARING' }),
    ]);
    expect(lifecycle.invalidOrderings).toEqual(['created<prepared']);
  });
});

describe('stage duration engine (pure)', () => {
  it('computes real durations and never substitutes zero for missing stages', () => {
    const flow = buildOrderFlow({
      order,
      events: fullChain('ORD104'),
      nowMs: T0 + 2000_000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    const byStage = Object.fromEntries(flow.stages.map((stage) => [stage.stage, stage]));
    expect(byStage.queue?.durationSeconds).toBe(522);
    expect(byStage.preparation?.durationSeconds).toBe(371);
    expect(byStage.serving?.durationSeconds).toBe(80);
    expect(byStage.settlement?.durationSeconds).toBe(88);
    expect(flow.totalDurationSeconds).toBe(1061);
    expect(flow.timeline.map((node) => [node.node, node.at !== null])).toEqual([
      ['CREATED', true],
      ['PREPARING', true],
      ['READY', true],
      ['SERVED', true],
      ['COMPLETED', false], // payment path: no ORDER_STATUS_CHANGED to COMPLETED exists
      ['PAID', true],
      ['CANCELLED', false],
    ]);
    expect(flow.dataQualityFlags).toEqual([]);
  });

  it('reports NOT_AVAILABLE for stages without both endpoints (created+paid only)', () => {
    const flow = buildOrderFlow({
      order,
      events: [event('ORD3', 'ORDER_CREATED', 0), event('ORD3', 'PAYMENT_SUCCESS', 45)],
      nowMs: T0 + 1000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    const byStage = Object.fromEntries(flow.stages.map((stage) => [stage.stage, stage]));
    expect(byStage.queue?.durationSeconds).toBeNull();
    expect(byStage.queue?.status).toBe('NOT_AVAILABLE');
    expect(byStage.settlement?.durationSeconds).toBeNull(); // servedAt missing — never invented
    expect(flow.totalDurationSeconds).toBe(45); // the only real pair
  });

  it('withholds negative durations and reports the invalid data', () => {
    const flow = buildOrderFlow({
      order,
      events: [
        event('ORD4', 'ORDER_CREATED', 100),
        event('ORD4', 'ORDER_STATUS_CHANGED', 50, { from: 'PENDING', to: 'PREPARING' }),
      ],
      nowMs: T0 + 1000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    const queue = flow.stages.find((stage) => stage.stage === 'queue');
    expect(queue?.durationSeconds).toBeNull();
    expect(flow.dataQualityFlags.join(' ')).toContain('end before start');
    expect(flow.dataQualityFlags.join(' ')).toContain('invalid chronology');
  });

  it('runs a live timer for the current stage of an active order (now − real stage start)', () => {
    const flow = buildOrderFlow({
      order: { orderId: 'ORD5', tableNumber: 2, status: 'PENDING' },
      events: [event('ORD5', 'ORDER_CREATED', 0)],
      nowMs: T0 + 522_000, // 8m42s after creation
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    const queue = flow.stages.find((stage) => stage.stage === 'queue');
    expect(queue?.isCurrent).toBe(true);
    expect(queue?.runningSeconds).toBe(522);
    expect(queue?.durationSeconds).toBeNull();
    expect(queue?.endedAt).toBeNull();
  });

  it('ends the running stage at cancellation (real terminal event)', () => {
    const flow = buildOrderFlow({
      order: { orderId: 'ORD6', tableNumber: 2, status: 'CANCELLED' },
      events: [
        event('ORD6', 'ORDER_CREATED', 0),
        event('ORD6', 'ORDER_STATUS_CHANGED', 120, { to: 'CANCELLED' }),
      ],
      nowMs: T0 + 1000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    const queue = flow.stages.find((stage) => stage.stage === 'queue');
    expect(queue?.durationSeconds).toBe(120);
    expect(flow.totalDurationSeconds).toBe(120);
  });
});

describe('bottleneck detection (pure, deterministic)', () => {
  it('picks the largest recorded stage and labels the basis honestly', () => {
    const flow = buildOrderFlow({
      order,
      events: fullChain('ORD104'),
      nowMs: T0 + 2000_000,
      thresholds: normalThresholds,
      baseline: null,
    });
    // every stage is NORMAL under these thresholds → observational largest
    expect(flow.primaryBottleneck).toEqual({
      stage: 'queue',
      seconds: 522,
      status: 'NORMAL',
      basis: 'LARGEST_RECORDED',
    });
  });

  it('classifies against documented thresholds when no eligible baseline exists', () => {
    const flow = buildOrderFlow({
      order: { orderId: 'ORD7', tableNumber: 2, status: 'PENDING' },
      events: [event('ORD7', 'ORDER_CREATED', 0)],
      nowMs: T0 + 660_000, // queue running 11 min → ELEVATED (8–15 min band)
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    expect(flow.primaryBottleneck?.status).toBe('ELEVATED');
    expect(flow.primaryBottleneck?.basis).toBe('THRESHOLD');
    const delayed = buildOrderFlow({
      order: { orderId: 'ORD7', tableNumber: 2, status: 'PENDING' },
      events: [event('ORD7', 'ORDER_CREATED', 0)],
      nowMs: T0 + 960_000, // 16 min → DELAYED
      thresholds: thresholdsFromEnv(),
      baseline: null,
    });
    expect(delayed.primaryBottleneck?.status).toBe('DELAYED');
    expect(decideAlert(delayed)).toEqual({ stage: 'queue', elapsedSeconds: 960 });
    expect(decideAlert(flow)).toBeNull(); // ELEVATED does not alert
  });

  it('uses historical percentiles when the stage baseline is eligible', () => {
    const baseline = {
      stages: {
        queue: { stage: 'queue', samples: 100, medianSeconds: 200, p75Seconds: 400, p90Seconds: 500, eligible: true },
        preparation: { stage: 'preparation', samples: 5, medianSeconds: 10, p75Seconds: 20, p90Seconds: 30, eligible: false },
        serving: { stage: 'serving', samples: 5, medianSeconds: 10, p75Seconds: 20, p90Seconds: 30, eligible: false },
        settlement: { stage: 'settlement', samples: 5, medianSeconds: 10, p75Seconds: 20, p90Seconds: 30, eligible: false },
      },
      availableStages: ['queue'],
      distribution: null,
      quality: { ordersWithEvents: 100, ordersTerminal: 100, chainsFull: 100, invalidSequenceOrders: 0, duplicateTransitionOrders: 0 },
      gate: { minSamples: 30, minMedianSeconds: 60, reasons: [] },
    } as unknown as HistoricalBaseline;

    const flow = buildOrderFlow({
      order,
      events: fullChain('ORD104'), // queue 522s ≥ p90 500 → DELAYED via PERCENTILE
      nowMs: T0 + 2000_000,
      thresholds: normalThresholds, // would be NORMAL by absolute rule — percentile wins when eligible
      baseline,
    });
    expect(flow.primaryBottleneck?.status).toBe('DELAYED');
    expect(flow.primaryBottleneck?.basis).toBe('PERCENTILE');
  });
});

describe('historical baseline gate (pure)', () => {
  const stats: StageStatsRow[] = [
    { stage: 'queue', samples: 100, invalid_sequences: 0, median_seconds: 120, p75_seconds: 200, p90_seconds: 300 },
    { stage: 'preparation', samples: 40, invalid_sequences: 1, median_seconds: 5, p75_seconds: 6, p90_seconds: 7 },
    { stage: 'serving', samples: 2, invalid_sequences: 0, median_seconds: 300, p75_seconds: 400, p90_seconds: 500 },
    { stage: 'settlement', samples: 0, invalid_sequences: 0, median_seconds: null, p75_seconds: null, p90_seconds: null },
  ];

  it('admits only stages with enough non-degenerate samples', () => {
    const baseline = evaluateBaseline({ stats, quality: { orders_with_events: 150, orders_terminal: 100, chains_full: 30, invalid_sequence_orders: 1, duplicate_transition_orders: 0 }, distribution: [] });
    expect(baseline.availableStages).toEqual(['queue']);
    expect(baseline.stages.queue.eligible).toBe(true);
    expect(baseline.stages.preparation.eligible).toBe(false); // median 5s < 60s (degenerate)
    expect(baseline.stages.serving.eligible).toBe(false); // 2 samples < 30
    expect(baseline.stages.settlement.eligible).toBe(false);
    expect(baseline.gate.reasons.length).toBe(4); // 3 stages below gate + distribution below sample gate
    expect(baseline.quality.invalidSequenceOrders).toBe(1);
  });

  it('computes distribution shares only above the sample gate', () => {
    const ok = evaluateBaseline({ stats, quality: { orders_with_events: 150, orders_terminal: 100, chains_full: 30, invalid_sequence_orders: 0, duplicate_transition_orders: 0 }, distribution: [{ stage: 'queue', count: 48 }, { stage: 'preparation', count: 31 }, { stage: 'serving', count: 12 }] });
    expect(ok.distribution).toEqual([
      { stage: 'queue', count: 48, share: 48 / 91 },
      { stage: 'preparation', count: 31, share: 31 / 91 },
      { stage: 'serving', count: 12, share: 12 / 91 },
    ]);
    const tooFew = evaluateBaseline({ stats, quality: { orders_with_events: 10, orders_terminal: 10, chains_full: 1, invalid_sequence_orders: 0, duplicate_transition_orders: 0 }, distribution: [{ stage: 'queue', count: 3 }] });
    expect(tooFew.distribution).toBeNull();
  });
});

describe('explanation engine (pure — observational language)', () => {
  it('states the largest recorded delay without causal claims', () => {
    const flow = buildOrderFlow({
      order,
      events: fullChain('ORD104'),
      nowMs: T0 + 2000_000,
      thresholds: normalThresholds,
      baseline: null,
    });
    const texts = flow.explanations.map((entry) => entry.text).join('\n');
    expect(texts).toContain('The largest recorded delay occurred during kitchen queue: took 8m 42s.');
    expect(texts).toContain('documented operational thresholds');
    expect(texts).not.toMatch(/caused|because of the kitchen/i);
  });

  it('adds kitchen-queue context only for queue/preparation bottlenecks', () => {
    const snapshot = {
      pendingItems: 7,
      preparingItems: 4,
      activeOrders: 6,
      workloadItems: 11,
      topCategories: [],
    };
    const queueFlow = buildOrderFlow({
      order: { orderId: 'ORD8', tableNumber: 2, status: 'PENDING' },
      events: [event('ORD8', 'ORDER_CREATED', 0)],
      nowMs: T0 + 960_000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
      kitchenSnapshot: snapshot,
    });
    expect(queueFlow.explanations.map((entry) => entry.text).join('\n')).toContain(
      'Current kitchen queue: 11 item(s) across 6 active order(s).',
    );

    const servingFlow = buildOrderFlow({
      order: { orderId: 'ORD9', tableNumber: 2, status: 'READY' },
      events: [
        event('ORD9', 'ORDER_CREATED', 0),
        event('ORD9', 'ORDER_STATUS_CHANGED', 10, { from: 'PENDING', to: 'PREPARING' }),
        event('ORD9', 'ORDER_STATUS_CHANGED', 20, { to: 'READY' }),
      ],
      nowMs: T0 + 900_000,
      thresholds: thresholdsFromEnv(),
      baseline: null,
      kitchenSnapshot: snapshot,
    });
    // serving-stage bottleneck: the kitchen-queue context must NOT be attached
    expect(servingFlow.primaryBottleneck?.stage).toBe('serving');
    const servingTexts = servingFlow.explanations.map((entry) => entry.text).join('\n');
    expect(servingTexts).not.toContain('Current kitchen queue');
  });
});

// --- API surface (requires DB) ---------------------------------------------------

const MENU = { A: 9851 };
const T = { A: 9851, B: 9852 };
const FIXTURE_TABLES = Object.values(T);

let adminToken = '';
let staffToken = '';
let customerToken = '';

interface OrderFlowShape {
  orderId: string;
  status: string;
  isTerminal: boolean;
  timeline: { node: string; at: string | null }[];
  stages: Array<{ stage: string; durationSeconds: number | null; runningSeconds: number | null; status: string; isCurrent: boolean }>;
  totalDurationSeconds: number | null;
  primaryBottleneck: { stage: string; status: string; basis: string } | null;
  explanations: Array<{ feature: string; text: string }>;
  dataQualityFlags: string[];
}

describeDb('order flow API (requires a reachable DATABASE_URL)', () => {
  const cleanFixtures = async () => {
    // Payment rows Restrict order deletion — payments go first (paid lifecycle fixture).
    await prisma.payment.deleteMany({ where: { order: { tableNumber: { gte: Math.min(...FIXTURE_TABLES) } } } });
    await prisma.order.deleteMany({ where: { tableNumber: { gte: Math.min(...FIXTURE_TABLES) } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.A } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: Math.min(...FIXTURE_TABLES) } } });
  };

  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
    await cleanFixtures(); // idempotent start — a previous failed run must not wedge this suite
    await prisma.menuItem.createMany({
      data: [{ id: MENU.A, name: 'P12 FL', category: 'Mains', price: 100, available: true }],
    });
  });

  afterAll(cleanFixtures);

  it('enforces the kitchen-board role matrix: 401 anon, 403 CUSTOMER, 200 STAFF + ADMIN', async () => {
    expect((await request(app).get('/api/v1/orders/flow/summary')).status).toBe(401);
    expect((await request(app).get('/api/v1/orders/flow/summary').set(auth(customerToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/orders/flow/summary').set(auth(staffToken))).status).toBe(200);
    expect((await request(app).get('/api/v1/orders/flow/summary').set(auth(adminToken))).status).toBe(200);
  });

  it('full lifecycle through the real API: durations recorded at every real transition', async () => {
    await prisma.restaurantTable.createMany({
      data: FIXTURE_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
    });
    const created = await request(app).post('/api/v1/orders').set(auth(staffToken)).send({
      tableNumber: T.A,
      items: [{ foodId: MENU.A, quantity: 2 }],
    });
    expect(created.status).toBe(200);
    const orderId = created.body.orderId as string;

    const setStatus = async (status: string) => {
      const res = await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(staffToken)).send({ status });
      expect(res.status).toBe(200);
    };

    // Active: current stage queue, timer running from the real creation event
    const active = (await request(app).get(`/api/v1/orders/flow/${orderId}`).set(auth(adminToken))).body as OrderFlowShape;
    const activeQueue = active.stages.find((stage) => stage.stage === 'queue');
    expect(activeQueue?.isCurrent).toBe(true);
    expect(activeQueue?.runningSeconds).not.toBeNull();
    expect(active.timeline[0]).toEqual({ node: 'CREATED', at: expect.any(String) });

    await setStatus('PREPARING');
    await setStatus('READY');
    await setStatus('SERVED');

    const served = (await request(app).get(`/api/v1/orders/flow/${orderId}`).set(auth(adminToken))).body as OrderFlowShape;
    const byStage = Object.fromEntries(served.stages.map((stage) => [stage.stage, stage]));
    expect(byStage.queue?.durationSeconds).not.toBeNull(); // real recorded duration (small, but real)
    expect(byStage.preparation?.durationSeconds).not.toBeNull();
    expect(byStage.serving?.durationSeconds).not.toBeNull();
    expect(byStage.settlement?.isCurrent).toBe(true);
    expect(served.isTerminal).toBe(false);

    const paid = await request(app).post(`/api/v1/orders/${orderId}/pay`).set(auth(staffToken)).send({ method: 'CASH' });
    expect(paid.status).toBe(200);

    const settled = (await request(app).get(`/api/v1/orders/flow/${orderId}`).set(auth(adminToken))).body as OrderFlowShape;
    const settledStages = Object.fromEntries(settled.stages.map((stage) => [stage.stage, stage]));
    expect(settled.isTerminal).toBe(true);
    expect(settledStages.settlement?.durationSeconds).not.toBeNull();
    expect(settled.timeline.find((node) => node.node === 'PAID')?.at).toEqual(expect.any(String));
    expect(settled.totalDurationSeconds).not.toBeNull();
    expect(settled.primaryBottleneck).not.toBeNull();
    expect(settled.primaryBottleneck?.basis).toBe('LARGEST_RECORDED');
    expect(settled.dataQualityFlags).toEqual([]);
    expect(settled.explanations.length).toBeGreaterThan(0);
  });

  it('summary counts and server-side filters reflect live orders', async () => {
    const summary = (await request(app).get('/api/v1/orders/flow/summary').set(auth(adminToken))).body as {
      counts: { active: number; delayed: number };
      activeOrders: OrderFlowShape[];
      historical: { available: boolean; gate: { reasons: string[] }; quality: { ordersWithEvents: number }; distribution: unknown };
    };
    expect(summary.counts.active).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(summary.activeOrders)).toBe(true);
    // historical block: honest gate (the recorded corpus is degenerate — doc 04)
    expect(typeof summary.historical.available).toBe('boolean');
    expect(Array.isArray(summary.historical.gate.reasons)).toBe(true);
    expect(summary.historical.quality.ordersWithEvents).toBeGreaterThanOrEqual(0);

    const filtered = (await request(app).get('/api/v1/orders/flow/summary?status=SERVED').set(auth(adminToken)))
      .body as { activeOrders: OrderFlowShape[] };
    expect(filtered.activeOrders.every((flow) => flow.status === 'SERVED')).toBe(true);

    const staged = (await request(app).get('/api/v1/orders/flow/summary?stage=queue').set(auth(adminToken)))
      .body as { activeOrders: OrderFlowShape[] };
    expect(staged.activeOrders.every((flow) => flow.primaryBottleneck?.stage === 'queue')).toBe(true);
  });

  it('unknown order → 404, malformed orderId → 400 (validation)', async () => {
    expect((await request(app).get('/api/v1/orders/flow/ORD99999999').set(auth(adminToken))).status).toBe(404);
    expect((await request(app).get('/api/v1/orders/flow/not-an-order-id').set(auth(adminToken))).status).toBe(400);
    expect((await request(app).get('/api/v1/orders/flow/summary?minSeconds=notanumber').set(auth(adminToken))).status).toBe(400);
  });
});
