import { describe, expect, it } from 'vitest';
import {
  DEMAND_THRESHOLDS,
  TREND_STABLE_THRESHOLD_PERCENT,
  allChecksPass,
  classifyTrend,
  evaluateSufficiency,
  firstFailedReason,
  getItemDemand,
  getMenuDemand,
  peakHour,
  projectItem,
  sharePercent,
  splitDemand,
  unitsPerOrder,
  weeklyChecksPass,
} from '../src/services/menu-demand.service.js';
import type { ReadinessEvidence } from '../src/repositories/menu-demand.repository.js';
import type { ItemDemandRow } from '../src/repositories/menu-demand.repository.js';
import { pingDatabase } from '../src/config/database.js';

// The 'live aggregate' section calls getMenuDemand() against PostgreSQL; the
// pure definition/gate/trend suites stay runnable without a database.
const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — menu-demand live checks SKIPPED');
}

const evidence = (over: Partial<ReadinessEvidence> = {}): ReadinessEvidence => ({
  events: 0,
  eventsJoiningLiveOrder: 0,
  eventsOrphaned: 0,
  distinctDays: 0,
  spanDays: 0,
  maxEventsForSingleItem: 0,
  earliestEventAt: null,
  latestEventAt: null,
  ...over,
});

const row = (over: Partial<ItemDemandRow> = {}): ItemDemandRow => ({
  id: 101,
  name: 'Chicken Biriyani',
  category: 'Main Course',
  priceCents: 18000,
  available: true,
  netUnits: 0,
  completedUnits: 0,
  inFlightUnits: 0,
  cancelledUnits: 0,
  ordersWithItem: 0,
  revenueExGstCents: 0,
  ...over,
});

describe('demand definition — cancellations are never demand', () => {
  it('excludes cancelled units from net demand but still reports them', () => {
    const split = splitDemand({ completed: 2, inFlight: 1, cancelled: 4 });

    expect(split.netUnits).toBe(3);
    expect(split.completedUnits).toBe(2);
    expect(split.inFlightUnits).toBe(1);
    expect(split.cancelledUnits).toBe(4);
    expect(split.orderedUnits).toBe(7);
  });

  it('keeps in-flight (ordered, not yet settled) units inside net demand', () => {
    // PENDING/PREPARING/READY/SERVED are not terminal; a guest who has
    // ordered has expressed demand even before payment.
    expect(splitDemand({ completed: 0, inFlight: 3, cancelled: 0 }).netUnits).toBe(3);
  });
});

describe('shares state their denominator', () => {
  it('computes percentages and guards a zero total', () => {
    expect(sharePercent(23, 100)).toBe(23);
    expect(sharePercent(1, 3)).toBe(33.3);
    expect(sharePercent(5, 0)).toBe(0);
  });

  it('returns null units-per-order when the item was never ordered', () => {
    expect(unitsPerOrder(0, 0)).toBeNull();
    expect(unitsPerOrder(9, 3)).toBe(3);
  });
});

describe('sparse and new menu items are never shown as zero-demand forecasts', () => {
  it('flags an item with no sales as NO_RECORDED_DEMAND', () => {
    const view = projectItem(row(), { netUnits: 10, orders: 5 }, true);

    expect(view.demandStatus).toBe('NO_RECORDED_DEMAND');
    expect(view.forecastStatus).toBe('INSUFFICIENT_DATA');
    expect(view.forecastReason).toMatch(/not evidence of demand/i);
  });

  it('refuses a forecast for an item below the per-item sample floor', () => {
    const view = projectItem(row({ completedUnits: 4, ordersWithItem: 4 }), { netUnits: 4, orders: 4 }, false);

    expect(view.forecastStatus).toBe('INSUFFICIENT_DATA');
    expect(view.forecastReason).toContain(String(DEMAND_THRESHOLDS.MIN_EVENTS_PER_ITEM));
  });

  it('allows a baseline only when the item clears the sample floor', () => {
    const view = projectItem(
      row({ completedUnits: 40, ordersWithItem: 40 }),
      { netUnits: 40, orders: 40 },
      true,
    );
    expect(view.forecastStatus).toBe('BASELINE_ACTIVE');
  });
});

describe('sufficiency gates are measured, not assumed', () => {
  it('fails every check on an empty dataset and names the reason', () => {
    const checks = evaluateSufficiency(evidence());

    expect(checks.every((check) => !check.passed)).toBe(true);
    expect(allChecksPass(checks)).toBe(false);
    expect(firstFailedReason(checks)).toMatch(/distinct_days_with_demand/);
  });

  it('passes only when every measured dimension clears its threshold', () => {
    const rich = evidence({
      events: 500,
      eventsJoiningLiveOrder: 500,
      distinctDays: 30,
      spanDays: 30,
      maxEventsForSingleItem: 120,
    });
    expect(allChecksPass(evaluateSufficiency(rich))).toBe(true);
  });

  it('requires two full weeks before weekly patterns are allowed', () => {
    const oneWeek = evidence({ events: 500, distinctDays: 7, spanDays: 7, maxEventsForSingleItem: 99 });
    expect(allChecksPass(evaluateSufficiency(oneWeek))).toBe(true);
    expect(weeklyChecksPass(oneWeek)).toBe(false);

    const twoWeeks = { ...oneWeek, distinctDays: 14 };
    expect(weeklyChecksPass(twoWeeks)).toBe(true);
  });
});

describe('trend classification never invents a direction', () => {
  it('refuses to classify when the dataset is insufficient', () => {
    expect(classifyTrend(412, 347, false)).toEqual({ status: 'INSUFFICIENT_DATA', changePercent: null });
  });

  it('refuses when the comparison window has no baseline', () => {
    expect(classifyTrend(10, 0, true).status).toBe('INSUFFICIENT_DATA');
  });

  it('classifies only outside the documented noise floor', () => {
    expect(classifyTrend(100, 103, true).status).toBe('STABLE'); // 2.9% < 5%
    expect(classifyTrend(103, 100, true).status).toBe('STABLE');
    expect(classifyTrend(412, 347, true)).toEqual({ status: 'INCREASING', changePercent: 18.7 });
    // (347 - 412) / 412 = -0.15776… → -15.8 after 1dp rounding
    expect(classifyTrend(347, 412, true)).toEqual({ status: 'DECREASING', changePercent: -15.8 });
  });

  it('documents the noise floor it uses', () => {
    expect(TREND_STABLE_THRESHOLD_PERCENT).toBe(5);
  });
});

describe('peak hour requires a strict winner', () => {
  it('returns the busiest bucket', () => {
    expect(peakHour([
      { hourUtc: 12, units: 21 },
      { hourUtc: 13, units: 46 },
    ])).toEqual({ hourUtc: 13, units: 46 });
  });

  it('returns null on a tie — no invented peak', () => {
    expect(peakHour([
      { hourUtc: 12, units: 20 },
      { hourUtc: 13, units: 20 },
    ])).toBeNull();
  });

  it('returns null with no data', () => {
    expect(peakHour([])).toBeNull();
  });
});

describeDb('live aggregate', () => {
  it('reports real numbers and refuses time-based claims on thin history', async () => {
    const response = await getMenuDemand();

    // Totals are internally consistent.
    const t = response.totals;
    expect(t.netUnits).toBe(t.completedUnits + t.inFlightUnits);
    expect(t.orderedUnits).toBe(t.completedUnits + t.inFlightUnits + t.cancelledUnits);
    expect(t.netUnits).toBe(
      response.items.reduce((sum, item) => sum + item.demand.netUnits, 0),
    );

    // Every menu item appears, including those that never sold.
    expect(response.items.length).toBe(t.menuItems);
    expect(t.itemsWithDemand + t.itemsWithoutDemand).toBe(t.menuItems);

    // Category rollup matches the item rollup.
    expect(response.categories.reduce((sum, c) => sum + c.netUnits, 0)).toBe(t.netUnits);

    // No forecast is ever fabricated.
    expect(response.readiness.forecast.status).toBe('INSUFFICIENT_DATA');
    expect(response.readiness.trend.status).toBe('INSUFFICIENT_DATA');
    expect(response.readiness.trend.changePercent).toBeNull();

    // Availability is never presented as demand.
    expect(response.readiness.notes.join(' ')).toMatch(/availability/i);
  });

  it('gates hourly buckets on sufficiency rather than always computing them', async () => {
    const response = await getMenuDemand();
    const sufficient = response.readiness.status === 'AVAILABLE';

    if (!sufficient) {
      expect(response.readiness.peakPeriod.bucketsUtc).toEqual([]);
      expect(response.readiness.peakPeriod.peakHourUtc).toBeNull();
      expect(response.readiness.dayOfWeek.buckets).toEqual([]);
    }
  });

  it('states observed vs required for every failed check', async () => {
    const response = await getMenuDemand();
    for (const check of response.readiness.checks) {
      expect(check.required).toMatch(/>=|=>/);
      expect(check.observed.length).toBeGreaterThan(0);
      expect(check.rationale.length).toBeGreaterThan(0);
    }
  });

  it('serves a single item inside the same readiness envelope', async () => {
    const any = await getMenuDemand();
    const target = any.items[0];
    expect(target).toBeDefined();

    const single = await getItemDemand(target!.foodId);
    expect(single.item?.foodId).toBe(target!.foodId);
    expect(single.readiness.forecast.status).toBe('INSUFFICIENT_DATA');
  });
});