import { describe, expect, it } from 'vitest';
import {
  aggregatePressure,
  buildOverallPressure,
  computeDemandPressure,
  computeKitchenPressure,
  computeOrderFlowPressure,
  computeTablePressure,
  countIndependentSources,
  deviationPercent,
  PRESSURE_STATES,
  type PressureComponent,
  type PressureFreshness,
} from '../src/services/pressure-calculation.service.js';

/**
 * QUEUE PRESSURE INDEX — unit tests (Novelty 9).
 *
 * These cover the pure calculation layer only: no database, no clock. The
 * properties asserted here are the ones the specification calls non-negotiable
 * — insufficient data never becomes normal, unsupported signals are never
 * aggregated, correlated signals are not double counted, and no component can
 * emit a state outside the documented vocabulary.
 */

const NOW = Date.parse('2026-10-04T18:30:00.000Z');

function fresh(overrides: Partial<PressureFreshness> = {}): PressureFreshness {
  return {
    generatedAt: new Date(NOW).toISOString(),
    observedAt: new Date(NOW - 4000).toISOString(),
    freshness: 'LIVE',
    source: 'test',
    ageSeconds: 4,
    ...overrides,
  };
}

const LABELS: Record<PressureComponent['signal'], string> = {
  kitchen: 'Kitchen',
  orderFlow: 'Order Flow',
  tables: 'Tables',
  demand: 'Demand',
};

/** Minimal valid component used to drive the aggregator in isolation. */
function component(
  signal: PressureComponent['signal'],
  state: PressureComponent['state'],
): PressureComponent {
  return {
    signal,
    label: LABELS[signal],
    state,
    observedValue: 1,
    observedUnit: 'unit',
    baseline: { type: 'CAPACITY_RATIO', value: 1, basis: 'test', samples: null },
    deviationPercent: 0,
    comparison: 'test',
    evidence: [{ label: 'test', observed: '1', comparison: 'fixture' }],
    freshness: fresh(),
    modelStatus: 'BASELINE_ACTIVE',
    limitations: [],
  };
}

// --- state vocabulary --------------------------------------------------------

describe('pressure state vocabulary', () => {
  it('exposes exactly the documented states', () => {
    expect([...PRESSURE_STATES]).toEqual([
      'NO_DATA',
      'INSUFFICIENT_DATA',
      'NORMAL',
      'ELEVATED',
      'HIGH',
      'CRITICAL',
    ]);
  });

  it('never contains a numeric score field', () => {
    const kitchen = computeKitchenPressure({
      nowMs: NOW,
      snapshot: { pendingItems: 4, preparingItems: 3, activeOrders: 2, workloadItems: 7 },
      capacityItems: 12,
      elevatedPercent: 60,
      highPercent: 85,
      modelVersion: 'baseline-v1',
      lastEventAtMs: NOW - 2000,
    });
    expect(Object.keys(kitchen)).not.toContain('score');
    expect(Object.keys(kitchen)).not.toContain('value');
    // deviationPercent is a documented ratio against a baseline, not a score.
    expect(kitchen.deviationPercent).toBeTypeOf('number');
  });
});

// --- helpers -----------------------------------------------------------------

describe('deviationPercent', () => {
  it('returns null for a zero baseline instead of dividing', () => {
    expect(deviationPercent(5, 0)).toBeNull();
  });

  it('rounds to one decimal place', () => {
    expect(deviationPercent(9, 12)).toBe(-25);
    expect(deviationPercent(10, 12)).toBe(-16.7);
  });
});

// --- kitchen -----------------------------------------------------------------

describe('computeKitchenPressure', () => {
  const base = {
    nowMs: NOW,
    capacityItems: 12,
    elevatedPercent: 60,
    highPercent: 85,
    modelVersion: 'baseline-v1',
    lastEventAtMs: NOW - 2000,
  };

  it('reports NO_DATA when the snapshot is unavailable', () => {
    const result = computeKitchenPressure({ ...base, snapshot: null });
    expect(result.state).toBe('NO_DATA');
    expect(result.modelStatus).toBe('MODEL_UNAVAILABLE');
    expect(result.baseline.type).toBe('NOT_AVAILABLE');
  });

  it('is NORMAL below the elevated capacity ratio', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 2, preparingItems: 1, activeOrders: 2, workloadItems: 3 },
    });
    expect(result.state).toBe('NORMAL');
    expect(result.baseline.type).toBe('CAPACITY_RATIO');
    expect(result.baseline.value).toBe(12);
    expect(result.observedValue).toBe(3);
  });

  it('is ELEVATED at the documented elevated threshold', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 8, preparingItems: 0, activeOrders: 3, workloadItems: 8 },
    });
    expect(result.state).toBe('ELEVATED');
  });

  it('is HIGH at the documented high threshold', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 11, preparingItems: 0, activeOrders: 4, workloadItems: 11 },
    });
    expect(result.state).toBe('HIGH');
  });

  it('is CRITICAL only when the load is at capacity AND the prediction stays above it', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 12, preparingItems: 0, activeOrders: 4, workloadItems: 12 },
      predictedWorkloadItems: 20,
    });
    expect(result.state).toBe('CRITICAL');
    const evidence = result.evidence.find((line) => line.label.includes('Predicted'));
    expect(evidence).toBeDefined();
    expect(evidence?.comparison).toContain('PREDICTED');
  });

  it('does not reach CRITICAL on an overloaded instant alone', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 12, preparingItems: 0, activeOrders: 4, workloadItems: 12 },
      predictedWorkloadItems: 3,
    });
    expect(result.state).toBe('HIGH');
  });

  it('always states that capacity is configuration, not measurement', () => {
    const result = computeKitchenPressure({
      ...base,
      snapshot: { pendingItems: 1, preparingItems: 0, activeOrders: 1, workloadItems: 1 },
    });
    expect(result.limitations.join(' ')).toContain('not a measured throughput');
  });
});

// --- order flow --------------------------------------------------------------

describe('computeOrderFlowPressure', () => {
  const base = {
    nowMs: NOW,
    historicalAvailable: true,
    documentedElevatedMinutes: { preparation: 15, queue: 8 },
    documentedDelayedMinutes: { preparation: 25, queue: 15 },
    lastEventAtMs: NOW - 3000,
  };

  it('reports INSUFFICIENT_DATA rather than NORMAL when no baseline exists', () => {
    const result = computeOrderFlowPressure({
      ...base,
      historicalAvailable: false,
      activeOrders: [
        { orderId: 'ORD1', stage: 'preparation', status: 'NORMAL', seconds: 60, baselineP75Seconds: null },
      ],
    });
    expect(result.state).toBe('INSUFFICIENT_DATA');
    expect(result.modelStatus).toBe('INSUFFICIENT_DATA');
  });

  it('is NORMAL when orders are inside the comparable range', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: [
        { orderId: 'ORD1', stage: 'preparation', status: 'NORMAL', seconds: 300, baselineP75Seconds: 900 },
        { orderId: 'ORD2', stage: 'serving', status: 'NORMAL', seconds: 120, baselineP75Seconds: 600 },
      ],
    });
    expect(result.state).toBe('NORMAL');
    expect(result.observedValue).toBe(0);
  });

  it('is NORMAL for a large volume of orders that are all in range', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: Array.from({ length: 12 }, (_, index) => ({
        orderId: `ORD${index}`,
        stage: 'preparation',
        status: 'NORMAL' as const,
        seconds: 300,
        baselineP75Seconds: 900,
      })),
    });
    expect(result.state).toBe('NORMAL');
  });

  it('is ELEVATED for a single delayed order', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: [
        { orderId: 'ORD1', stage: 'preparation', status: 'DELAYED', seconds: 1800, baselineP75Seconds: 900 },
      ],
    });
    expect(result.state).toBe('ELEVATED');
    expect(result.observedValue).toBe(1);
  });

  it('is ELEVATED for three elevated orders', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: Array.from({ length: 3 }, (_, index) => ({
        orderId: `ORD${index}`,
        stage: 'preparation',
        status: 'ELEVATED' as const,
        seconds: 1000,
        baselineP75Seconds: 900,
      })),
    });
    expect(result.state).toBe('ELEVATED');
  });

  it('is HIGH for five delayed orders', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: Array.from({ length: 5 }, (_, index) => ({
        orderId: `ORD${index}`,
        stage: 'preparation',
        status: 'DELAYED' as const,
        seconds: 2000,
        baselineP75Seconds: 900,
      })),
    });
    expect(result.state).toBe('HIGH');
  });

  it('names the longest delayed order and its baseline in the evidence', () => {
    const result = computeOrderFlowPressure({
      ...base,
      activeOrders: [
        { orderId: 'ORD1', stage: 'preparation', status: 'DELAYED', seconds: 1800, baselineP75Seconds: 900 },
        { orderId: 'ORD2', stage: 'preparation', status: 'DELAYED', seconds: 3600, baselineP75Seconds: 900 },
      ],
    });
    const line = result.evidence.find((entry) => entry.observed.startsWith('ORD2'));
    expect(line).toBeDefined();
    expect(line?.comparison).toBe('exceeds comparable baseline');
  });
});

// --- tables ------------------------------------------------------------------

describe('computeTablePressure', () => {
  const base = {
    nowMs: NOW,
    totalTables: 10,
    occupiedTables: 4,
    smallestPartySize: 2,
    totalSeats: 44,
    reservationsSupported: false,
    lastEventAtMs: NOW - 1000,
  };

  it('reports NO_DATA when no tables exist', () => {
    const result = computeTablePressure({
      ...base,
      totalTables: 0,
      occupiedTables: 0,
      offerableForSmallestParty: 0,
      availableSeats: 0,
    });
    expect(result.state).toBe('NO_DATA');
  });

  it('is NORMAL when several tables can still seat the smallest party', () => {
    const result = computeTablePressure({
      ...base,
      offerableForSmallestParty: 5,
      availableSeats: 26,
    });
    expect(result.state).toBe('NORMAL');
    expect(result.baseline.type).toBe('ALLOCATION_FEASIBILITY');
  });

  it('is ELEVATED when exactly one table can seat the smallest party', () => {
    const result = computeTablePressure({
      ...base,
      offerableForSmallestParty: 1,
      availableSeats: 2,
    });
    expect(result.state).toBe('ELEVATED');
  });

  it('is HIGH when no table can seat the smallest party', () => {
    const result = computeTablePressure({
      ...base,
      occupiedTables: 10,
      offerableForSmallestParty: 0,
      availableSeats: 0,
    });
    expect(result.state).toBe('HIGH');
    expect(result.comparison).toContain('no table can currently seat');
  });

  it('states that no historical utilisation baseline exists', () => {
    const result = computeTablePressure({
      ...base,
      offerableForSmallestParty: 4,
      availableSeats: 20,
    });
    expect(result.limitations.join(' ')).toContain('no historical table-utilization baseline');
  });
});

// --- demand ------------------------------------------------------------------

describe('computeDemandPressure', () => {
  const base = {
    nowMs: NOW,
    completedUnits: 40,
    cancelledUnits: 2,
    distinctOrders: 9,
    kitchenCapacityItems: 12,
    distinctDays: 1,
    lastEventAtMs: NOW - 5000,
  };

  it('reports NO_DATA when nothing has ever been ordered', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 0,
      completedUnits: 0,
      distinctOrders: 0,
      timeBasedStatus: 'INSUFFICIENT_DATA',
    });
    expect(result.state).toBe('NO_DATA');
  });

  it('is NORMAL when few units are in flight', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 3,
      timeBasedStatus: 'AVAILABLE',
    });
    expect(result.state).toBe('NORMAL');
  });

  it('is ELEVATED once in-flight units pass 60% of kitchen capacity', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 8,
      timeBasedStatus: 'AVAILABLE',
    });
    expect(result.state).toBe('ELEVATED');
  });

  it('is HIGH when in-flight units reach kitchen capacity', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 12,
      timeBasedStatus: 'AVAILABLE',
    });
    expect(result.state).toBe('HIGH');
  });

  it('reports the withheld time-based capability with its evidence', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 4,
      timeBasedStatus: 'INSUFFICIENT_DATA',
      distinctDays: 1,
    });
    expect(result.modelStatus).toBe('INSUFFICIENT_DATA');
    const line = result.evidence.find((entry) => entry.label.includes('Time-based'));
    expect(line?.observed).toBe('INSUFFICIENT_DATA');
    expect(line?.comparison).toContain('1 distinct day');
  });

  it('states that dish demand is not ingredient consumption', () => {
    const result = computeDemandPressure({
      ...base,
      inFlightUnits: 2,
      timeBasedStatus: 'AVAILABLE',
    });
    expect(result.limitations.join(' ')).toContain('not ingredient consumption');
  });
});

// --- aggregation -------------------------------------------------------------

describe('countIndependentSources', () => {
  it('counts Kitchen and Order Flow as one source because they share orders', () => {
    const counted = countIndependentSources(
      [component('kitchen', 'HIGH'), component('orderFlow', 'HIGH')],
      (state) => state === 'HIGH',
    );
    expect(counted.count).toBe(1);
    expect(counted.groups).toEqual(['kitchen+orderFlow']);
  });

  it('counts Tables separately from Kitchen', () => {
    const counted = countIndependentSources(
      [component('kitchen', 'HIGH'), component('tables', 'HIGH')],
      (state) => state === 'HIGH',
    );
    expect(counted.count).toBe(2);
  });
});

describe('aggregatePressure', () => {
  it('is NORMAL when every signal is NORMAL', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'NORMAL'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('NORMAL');
  });

  it('does not let a single INSUFFICIENT_DATA signal create pressure', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'NORMAL'),
        component('orderFlow', 'INSUFFICIENT_DATA'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('NORMAL');
  });

  it('is ELEVATED for one elevated signal', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'ELEVATED'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('ELEVATED');
  });

  it('is HIGH for three independent elevated signals', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'ELEVATED'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'ELEVATED'),
        component('demand', 'ELEVATED'),
      ]).state,
    ).toBe('HIGH');
  });

  it('is ELEVATED for a single HIGH, because one domain alone is not systemic', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'HIGH'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('ELEVATED');
  });

  it('is HIGH for HIGH kitchen and HIGH tables, which are independent domains', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'HIGH'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'HIGH'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('HIGH');
  });

  it('is ELEVATED for HIGH kitchen and HIGH order flow, which share the same orders', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'HIGH'),
        component('orderFlow', 'HIGH'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('ELEVATED');
  });

  it('is HIGH for HIGH kitchen, HIGH order flow and ELEVATED demand', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'HIGH'),
        component('orderFlow', 'HIGH'),
        component('tables', 'NORMAL'),
        component('demand', 'ELEVATED'),
      ]).state,
    ).toBe('HIGH');
  });

  it('is CRITICAL whenever any single signal is CRITICAL', () => {
    expect(
      aggregatePressure([
        component('kitchen', 'NORMAL'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'CRITICAL'),
        component('demand', 'NORMAL'),
      ]).state,
    ).toBe('CRITICAL');
  });

  it('only ever emits a documented state', () => {
    const permutations = ['NORMAL', 'ELEVATED', 'HIGH', 'CRITICAL', 'INSUFFICIENT_DATA', 'NO_DATA'] as const;
    for (const a of permutations) {
      for (const b of permutations) {
        const result = aggregatePressure([component('kitchen', a), component('tables', b)]);
        expect(PRESSURE_STATES).toContain(result.state);
      }
    }
  });
});

// --- overall -----------------------------------------------------------------

describe('buildOverallPressure', () => {
  it('summarises a healthy floor honestly, naming what could not be assessed', () => {
    const overall = buildOverallPressure(
      [
        component('kitchen', 'NORMAL'),
        component('orderFlow', 'INSUFFICIENT_DATA'),
        component('tables', 'NORMAL'),
        component('demand', 'NORMAL'),
      ],
      fresh(),
    );
    expect(overall.state).toBe('NORMAL');
    expect(overall.summary).toContain('could not be fully assessed');
    expect(overall.summary).toContain('Order Flow');
  });

  it('lists every non-normal signal in the detail block', () => {
    const overall = buildOverallPressure(
      [
        component('kitchen', 'HIGH'),
        component('orderFlow', 'NORMAL'),
        component('tables', 'ELEVATED'),
        component('demand', 'NORMAL'),
      ],
      fresh(),
    );
    expect(overall.primarySignals).toEqual(['kitchen', 'tables']);
    expect(overall.detail).toHaveLength(2);
  });

  it('refuses to describe pressure as a judgement about people', () => {
    const overall = buildOverallPressure([component('kitchen', 'HIGH')], fresh());
    expect(overall.limitations.join(' ')).toContain('not staff performance');
  });
});