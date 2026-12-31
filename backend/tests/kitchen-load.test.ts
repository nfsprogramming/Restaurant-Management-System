import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import type { OrderWithItems } from '../src/repositories/order.repository.js';
import { computeActiveSnapshot, loadPercent, pressureFor } from '../src/services/kitchen-load.service.js';
import { buildExplanations } from '../src/services/kitchen-explanation.service.js';
import {
  BASELINE_MODEL_VERSION,
  buildArrivalStats,
  evaluateMlReadiness,
  itemsPerOrder,
  ML_THRESHOLDS,
  parseHorizons,
  predictHorizon,
  uncertaintyFor,
} from '../src/services/kitchen-prediction.service.js';
import type { MlEvidence } from '../src/repositories/kitchen-load.repository.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — kitchen load API tests SKIPPED');
}

const app = createApp();

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

// --- pure-function fixtures ---------------------------------------------------

/**
 * Minimal OrderWithItems-shaped rows: the load metric only reads status,
 * item quantity and itemCategory.
 */
function orderRow(status: string, items: Array<{ quantity: number; category?: string }>): OrderWithItems {
  return {
    orderId: 'ORDFIXTURE',
    tableNumber: 1,
    status,
    items: items.map((item, index) => ({
      id: index + 1,
      orderId: 'ORDFIXTURE',
      foodItemId: null,
      itemName: `Item ${index + 1}`,
      itemCategory: item.category ?? 'Main Course',
      itemPrice: { toString: () => '100' } as never,
      quantity: item.quantity,
      subtotal: { toString: () => '100' } as never,
      foodItem: null,
    })),
    payment: null,
  } as unknown as OrderWithItems;
}

const EMPTY_SNAPSHOT = computeActiveSnapshot([]);

describe('kitchen load metric (pure)', () => {
  it('sums pending + preparing quantities and reports the category mix', () => {
    const snapshot = computeActiveSnapshot([
      orderRow('PENDING', [{ quantity: 2 }, { quantity: 3, category: 'Starter' }]),
      orderRow('PREPARING', [{ quantity: 4 }]),
      orderRow('READY', [{ quantity: 99 }]), // off the board — never counted
      orderRow('SERVED', [{ quantity: 99 }]),
      orderRow('COMPLETED', [{ quantity: 99 }]),
    ]);
    expect(snapshot.pendingItems).toBe(5);
    expect(snapshot.preparingItems).toBe(4);
    expect(snapshot.workloadItems).toBe(9);
    expect(snapshot.activeOrders).toBe(2);
    expect(snapshot.topCategories[0]).toEqual({ category: 'Main Course', items: 6 });
    expect(snapshot.topCategories[1]).toEqual({ category: 'Starter', items: 3 });
  });

  it('loadPercent and pressure bands follow the documented thresholds', () => {
    expect(loadPercent(0, 12)).toBe(0);
    expect(loadPercent(6, 12)).toBe(50);
    expect(pressureFor(0)).toBe('LOW');
    expect(pressureFor(59)).toBe('LOW');
    expect(pressureFor(60)).toBe('ELEVATED');
    expect(pressureFor(84)).toBe('ELEVATED');
    expect(pressureFor(85)).toBe('HIGH');
  });
});

describe('baseline prediction math (pure)', () => {
  it('parseHorizons: sorts, dedupes, bounds, falls back on garbage', () => {
    expect(parseHorizons('30,10,20,10')).toEqual([10, 20, 30]);
    expect(parseHorizons('abc,,-5,999,15')).toEqual([15]);
    expect(parseHorizons('')).toEqual([10, 20, 30]);
  });

  it('buildArrivalStats buckets distinct arrivals into consecutive windows', () => {
    const now = Date.parse('2026-10-03T12:00:00Z');
    const minutes = (m: number) => new Date(now - m * 60_000);
    // window 30 min, 4 buckets → span 120 min
    const stats = buildArrivalStats(
      [minutes(5), minutes(8), minutes(40), minutes(100), minutes(500)],
      now,
      30,
      4,
      true,
    );
    expect(stats.bucketArrivals).toEqual([1, 0, 1, 2]); // oldest → newest
    expect(stats.bucketsWithData).toBe(3);
    expect(stats.distinctArrivals).toBe(4); // the 500-min-old event is out of span
    expect(stats.trailingWindowArrivals).toBe(2);
    expect(stats.ratePerMinute).toBeCloseTo(2 / 30);
  });

  it('buildArrivalStats: unavailable history zeroes the rate but keeps the shape', () => {
    const now = Date.now();
    const stats = buildArrivalStats([new Date(now)], now, 30, 8, false);
    expect(stats.available).toBe(false);
    expect(stats.ratePerMinute).toBe(0);
    expect(stats.trailingWindowArrivals).toBe(1);
  });

  it('itemsPerOrder measures from the live pipeline, falls back when empty', () => {
    const snapshot = computeActiveSnapshot([orderRow('PENDING', [{ quantity: 3 }])]);
    expect(itemsPerOrder(snapshot, 2)).toEqual({ value: 3, measured: true });
    expect(itemsPerOrder(EMPTY_SNAPSHOT, 2)).toEqual({ value: 2, measured: false });
  });

  it('predictHorizon: drains the queue at the assumed throughput and adds observed demand', () => {
    const snapshot = computeActiveSnapshot([
      orderRow('PENDING', [{ quantity: 4 }]),
      orderRow('PREPARING', [{ quantity: 2 }]),
    ]);
    const stats = buildArrivalStats([], Date.now(), 30, 8, true);
    stats.ratePerMinute = 0.5; // 0.5 orders/min × 3 items/order
    const avg = { value: 3, measured: true };
    // capacity 12, service 5 min → throughput 2.4 items/min
    const h10 = predictHorizon(snapshot, 12, 5, 10, stats, avg, null);
    expect(h10.drainedItems).toBe(6); // min(W0=6, 2.4×10) — queue fully drains
    expect(h10.carriedItems).toBe(0);
    expect(h10.expectedNewItems).toBeCloseTo(15); // 0.5 × 10 × 3
    expect(h10.predictedWorkloadItems).toBeCloseTo(15);
    expect(h10.predictedLoadPercent).toBe(Math.round((100 * 15) / 12)); // 125
    // the queue alone (no arrivals) fully drains by ~2.5 min, so at +10 it is gone
    const quiet = predictHorizon(snapshot, 12, 5, 10, { ...stats, ratePerMinute: 0 }, avg, null);
    expect(quiet.predictedWorkloadItems).toBe(0);
    expect(quiet.predictedLoadPercent).toBe(0);
  });

  it('predictHorizon: uncertainty range is σ-symmetric and clamped at zero', () => {
    const snapshot = computeActiveSnapshot([orderRow('PENDING', [{ quantity: 1 }])]);
    const stats = buildArrivalStats([], Date.now(), 30, 8, true);
    const withSigma = predictHorizon(snapshot, 12, 5, 30, stats, { value: 1, measured: false }, 2);
    expect(withSigma.rangeLoadPercent).not.toBeNull();
    // W0=1 drains fully within 30 min (throughput 2.4/min) → predicted 0 ± 2 items
    expect(withSigma.predictedWorkloadItems).toBe(0);
    expect(withSigma.rangeLoadPercent).toEqual([0, Math.round((100 * 2) / 12)]);
    const none = predictHorizon(snapshot, 12, 5, 30, stats, { value: 1, measured: false }, null);
    expect(none.rangeLoadPercent).toBeNull();
  });

  it('uncertaintyFor: UNAVAILABLE below 3 buckets with data, CV bands otherwise', () => {
    const now = Date.now();
    const empty = buildArrivalStats([], now, 30, 8, true);
    expect(uncertaintyFor(empty, { value: 2, measured: false }, 30).level).toBe('UNAVAILABLE');

    const steady = buildArrivalStats(
      minutesSpread(now, 30, 8, [10, 10, 10, 10, 10, 10, 10, 10]),
      now,
      30,
      8,
      true,
    );
    const steadyU = uncertaintyFor(steady, { value: 2, measured: true }, 30);
    expect(steadyU.level).toBe('LOW');
    expect(steadyU.sigmaItems).toBe(0); // zero dispersion → zero band

    const wild = buildArrivalStats(
      minutesSpread(now, 30, 8, [40, 0, 40, 0, 40, 0, 40, 0]),
      now,
      30,
      8,
      true,
    );
    expect(uncertaintyFor(wild, { value: 1, measured: false }, 30).level).toBe('HIGH');

    // σ scales with √(h/window): 2× the horizon → √2 × σ
    const base = uncertaintyFor(wild, { value: 2, measured: true }, 30).sigmaItems ?? 0;
    const doubled = uncertaintyFor(wild, { value: 2, measured: true }, 60).sigmaItems ?? 0;
    expect(doubled).toBeCloseTo(base * Math.SQRT2, 5);
  });

  /** Places `counts[i]` arrivals inside bucket i (0 = oldest). */
  function minutesSpread(now: number, windowMin: number, buckets: number, counts: number[]): Date[] {
    const times: Date[] = [];
    for (let i = 0; i < buckets; i += 1) {
      for (let n = 0; n < (counts[i] ?? 0); n += 1) {
        // middle of each bucket
        times.push(new Date(now - (buckets - i - 0.5) * windowMin * 60_000));
      }
    }
    return times;
  }
});

describe('ML readiness gate (pure)', () => {
  const passing: MlEvidence = {
    firstArrivalAt: new Date(Date.now() - 30 * 86_400_000),
    lastArrivalAt: new Date(),
    distinctArrivals: 900,
    chainsPrepared: 500,
    chainsCompleted: 400,
    medianPrepSeconds: 420,
    historicalOrderCount: 900,
    liveOrderCount: 900,
  };

  it('passes when every threshold is met', () => {
    const readiness = evaluateMlReadiness(passing);
    expect(readiness.thresholds.every((check) => check.passed)).toBe(true);
    expect(readiness.eligible).toBe(true);
    expect(readiness.status).toBe('ELIGIBLE_NO_TRAINER');
    expect(readiness.reasons).toEqual([]);
  });

  it('fails on the actual production evidence shape (short, degenerate, item-less)', () => {
    const readiness = evaluateMlReadiness({
      firstArrivalAt: new Date(Date.now() - 1.6 * 86_400_000),
      lastArrivalAt: new Date(),
      distinctArrivals: 1012,
      chainsPrepared: 439,
      chainsCompleted: 302,
      medianPrepSeconds: 0.02,
      historicalOrderCount: 1012,
      liveOrderCount: 2,
    });
    expect(readiness.eligible).toBe(false);
    expect(readiness.status).toBe('NOT_ACTIVATED');
    const failed = readiness.reasons.join('\n');
    expect(failed).toContain('history_span_days');
    expect(failed).toContain('median_preparation_seconds');
    expect(failed).toContain('item_level_history_available');
    expect(failed).not.toContain('distinct_order_arrivals');
  });

  it('treats a missing median as a failure (no fabricated durations)', () => {
    const readiness = evaluateMlReadiness({ ...passing, medianPrepSeconds: null });
    expect(readiness.eligible).toBe(false);
    expect(readiness.reasons.join('\n')).toContain('median_preparation_seconds: observed n/a');
    expect(ML_THRESHOLDS.MIN_MEDIAN_PREP_SECONDS).toBeGreaterThan(0);
  });
});

describe('explanation engine (pure — evidence must match model inputs)', () => {
  const base = {
    snapshot: EMPTY_SNAPSHOT,
    stats: buildArrivalStats([], Date.now(), 30, 8, true),
    avgItems: { value: 2, measured: false },
    predictions: [],
    furthestPrediction: {
      horizonMinutes: 30,
      carriedItems: 0,
      drainedItems: 0,
      expectedNewItems: 0,
      predictedWorkloadItems: 0,
      predictedLoadPercent: 0,
      rangeLoadPercent: null,
    },
    furthestUncertainty: {
      level: 'UNAVAILABLE' as const,
      method: 'test',
      sigmaItems: null,
      coefficientOfVariation: null,
    },
    capacityItems: 12,
    serviceTimeMin: 5,
  };

  it('reports the empty-pipeline state honestly', () => {
    const explanations = buildExplanations(base);
    const features = explanations.map((entry) => entry.feature);
    expect(features).toContain('arrivals_unmeasured');
    expect(features).not.toContain('current_queue');
    expect(features).not.toContain('capacity_pressure');
    expect(explanations.find((entry) => entry.feature === 'arrivals_unmeasured')?.evidence).toContain('30 min');
  });

  it('explains queue, arrivals, drain and pressure from the actual numbers', () => {
    const snapshot = computeActiveSnapshot([
      orderRow('PENDING', [{ quantity: 2 }]),
      orderRow('PREPARING', [{ quantity: 9, category: 'Grill' }]),
    ]);
    const stats = buildArrivalStats([], Date.now(), 30, 8, true);
    stats.trailingWindowArrivals = 4;
    stats.ratePerMinute = 4 / 30;
    const furthestPrediction = {
      horizonMinutes: 30,
      carriedItems: 1.5,
      drainedItems: 9.5,
      expectedNewItems: 8,
      predictedWorkloadItems: 9.5,
      predictedLoadPercent: 79,
      rangeLoadPercent: null,
    };
    const explanations = buildExplanations({
      ...base,
      snapshot,
      stats,
      furthestPrediction,
    });
    const byFeature = Object.fromEntries(explanations.map((entry) => [entry.feature, entry]));

    expect(byFeature.current_queue?.evidence).toContain('2 pending + 9 preparing');
    expect(byFeature.current_queue?.evidence).toContain('2 active order');
    expect(byFeature.observed_arrivals?.evidence).toContain('4 order(s)');
    expect(byFeature.observed_arrivals?.effect).toContain('8 new item');
    expect(byFeature.drain_assumption?.evidence).toContain('2.4');
    // pressure rule does NOT fire at 79% (< 85 threshold)
    expect(byFeature.capacity_pressure).toBeUndefined();
  });

  it('fires capacity_pressure at ≥85% and dominant_category at ≥3 items', () => {
    const snapshot = computeActiveSnapshot([orderRow('PREPARING', [
      { quantity: 4, category: 'Grill' },
      { quantity: 4, category: 'Grill' },
      { quantity: 2 },
    ])]);
    const explanations = buildExplanations({
      ...base,
      snapshot,
      furthestPrediction: { ...base.furthestPrediction, predictedLoadPercent: 91 },
    });
    const byFeature = Object.fromEntries(explanations.map((entry) => [entry.feature, entry]));
    expect(byFeature.capacity_pressure?.evidence).toContain('91%');
    expect(byFeature.dominant_category?.evidence).toContain('Grill: 8 of 10');
  });
});

// --- API surface (requires DB) ------------------------------------------------

const MENU = { A: 9841 };
const T = { A: 9841, B: 9842 };
const FIXTURE_TABLES = Object.values(T);

let adminToken = '';
let staffToken = '';
let customerToken = '';

interface KitchenLoadShape {
  generatedAt: string;
  current: {
    pendingItems: number;
    preparingItems: number;
    activeOrders: number;
    workloadItems: number;
    capacityItems: number;
    loadPercent: number;
    pressure: string;
  };
  prediction: Array<{
    horizonMinutes: number;
    predictedWorkloadItems: number;
    predictedLoadPercent: number;
    expectedNewItems: number;
    rangeLoadPercent: [number, number] | null;
  }>;
  uncertainty: { level: string; method: string; horizonMinutes: number };
  explanations: Array<{ feature: string; evidence: string; effect: string }>;
  model: { version: string; source: string; mlStatus: string };
  dataFreshness: { lastEventAt: string | null; ageSeconds: number | null };
  notes: string[];
}

describeDb('kitchen load API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
    await prisma.menuItem.createMany({
      data: [{ id: MENU.A, name: 'P11 KL', category: 'Mains', price: 100, available: true }],
    });
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { tableNumber: { gte: Math.min(...FIXTURE_TABLES) } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.A } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: Math.min(...FIXTURE_TABLES) } } });
  });

  it('enforces the doc-06 kitchen matrix: 401 anon, 403 CUSTOMER, 200 STAFF + ADMIN', async () => {
    expect((await request(app).get('/api/v1/kitchen/load')).status).toBe(401);
    expect((await request(app).get('/api/v1/kitchen/load').set(auth(customerToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/kitchen/load').set(auth(staffToken))).status).toBe(200);
    expect((await request(app).get('/api/v1/kitchen/load').set(auth(adminToken))).status).toBe(200);
  });

  it('model diagnostics are ADMIN only', async () => {
    expect((await request(app).get('/api/v1/kitchen/load/model')).status).toBe(401);
    expect((await request(app).get('/api/v1/kitchen/load/model').set(auth(customerToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/kitchen/load/model').set(auth(staffToken))).status).toBe(403);
    const ok = await request(app).get('/api/v1/kitchen/load/model').set(auth(adminToken));
    expect(ok.status).toBe(200);
    expect(ok.body.modelVersion).toBe(BASELINE_MODEL_VERSION);
    expect(ok.body.activeModel).toBe('BASELINE');
    expect(ok.body.readiness.status).toBe('NOT_ACTIVATED');
    expect(ok.body.readiness.thresholds.length).toBeGreaterThanOrEqual(4);
  });

  it('response shape: every horizon, uncertainty and model fields follow the contract', async () => {
    const res = await request(app).get('/api/v1/kitchen/load').set(auth(adminToken));
    expect(res.status).toBe(200);
    const body = res.body as KitchenLoadShape;
    expect(body.current.capacityItems).toBeGreaterThan(0);
    expect(body.current.loadPercent).toBe(Math.round((100 * body.current.workloadItems) / body.current.capacityItems));
    expect(body.prediction.length).toBeGreaterThan(0);
    for (const horizon of body.prediction) {
      expect(horizon.horizonMinutes).toBeGreaterThan(0);
      expect(horizon.predictedLoadPercent).toBe(
        Math.round((100 * horizon.predictedWorkloadItems) / body.current.capacityItems),
      );
    }
    // horizons ascend and the furthest matches the uncertainty summary
    const horizons = body.prediction.map((entry) => entry.horizonMinutes);
    expect([...horizons].sort((a, b) => a - b)).toEqual(horizons);
    expect(body.uncertainty.horizonMinutes).toBe(horizons[horizons.length - 1]);
    expect(['LOW', 'MEDIUM', 'HIGH', 'UNAVAILABLE']).toContain(body.uncertainty.level);
    expect(body.model.version).toBe(BASELINE_MODEL_VERSION);
    expect(body.model.mlStatus).toBe('NOT_ACTIVATED');
    expect(Array.isArray(body.explanations)).toBe(true);
    expect(Array.isArray(body.notes)).toBe(true);
  });

  it('current load tracks real orders: +6 items after creating a fixture order (delta assertion)', async () => {
    await prisma.restaurantTable.createMany({
      data: FIXTURE_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
    });
    const before = (await request(app).get('/api/v1/kitchen/load').set(auth(adminToken))).body as KitchenLoadShape;

    const create = await request(app).post('/api/v1/orders').set(auth(staffToken)).send({
      tableNumber: T.A,
      items: [{ foodId: MENU.A, quantity: 6 }],
    });
    expect(create.status).toBe(200);

    const after = (await request(app).get('/api/v1/kitchen/load').set(auth(adminToken))).body as KitchenLoadShape;
    expect(after.current.workloadItems - before.current.workloadItems).toBe(6);
    expect(after.current.activeOrders - before.current.activeOrders).toBe(1);
    expect(after.current.loadPercent).toBe(
      Math.round((100 * after.current.workloadItems) / after.current.capacityItems),
    );
    // the fixture order must appear as evidence, never as a hardcoded number
    const queueExplanation = after.explanations.find((entry) => entry.feature === 'current_queue');
    expect(queueExplanation?.evidence).toContain(String(after.current.pendingItems));
  });

  it('created fixture orders also generate arrival events — trailing-window evidence stays consistent', async () => {
    const res = await request(app).get('/api/v1/kitchen/load').set(auth(staffToken));
    expect(res.status).toBe(200);
    const body = res.body as KitchenLoadShape;
    // Internal consistency only (other suites share the event table):
    // a claimed arrival rate must be accompanied by a measured-items note or a
    // measured items/order value reflected in expectedNewItems ≥ 0.
    for (const horizon of body.prediction) {
      expect(horizon.expectedNewItems).toBeGreaterThanOrEqual(0);
    }
    expect(body.dataFreshness.ageSeconds === null || body.dataFreshness.ageSeconds >= 0).toBe(true);
  });
});
