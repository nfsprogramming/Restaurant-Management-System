import {
  getReadinessEvidence,
  listDemandByDayOfWeek,
  listDemandByHourUtc,
  listItemDemand,
  listUnattributedDemand,
  type DayOfWeekBucket,
  type HourBucket,
  type ItemDemandRow,
  type ReadinessEvidence,
  type UnattributedDemand,
} from '../repositories/menu-demand.repository.js';
import { centsToNumber } from '../utils/money.js';

/**
 * MENU DEMAND INTELLIGENCE (Novelty 5) — deterministic analytics with
 * MEASURED sufficiency gates.
 *
 * WHAT IS COMPUTABLE FROM THE DATA (no timestamps required)
 *   units, orders containing an item, cancellation split, revenue ex-GST,
 *   category rollup, menu-mix shares, availability-vs-demand separation.
 *   All of it is a grouped aggregate over MenuItem ⋈ OrderItem ⋈ Order.
 *
 * WHAT IS NOT COMPUTABLE — AND IS NEVER FABRICATED
 *   Trend (recent vs previous window), peak period, day-of-week pattern and
 *   item demand forecasting all require order history spread over days.
 *   `Order` has NO timestamps; the only time source is Notification
 *   ORDER_CREATED events, and the measured span decides everything.
 *
 *   On the verified dataset (docs/novelty-5/01): 8 orders, 8 units,
 *   1 distinct day, 0.006-day span. Every time-based capability therefore
 *   returns INSUFFICIENT_DATA with the observed-vs-required numbers attached,
 *   and NO prediction, trend percentage or peak hour is emitted.
 *
 * This mirrors the Novelty 2 precedent: ship the analytics that are real,
 * gate the rest behind thresholds that are measured, never guessed.
 */

/** Capability states. Mirrors the Novelty 2 vocabulary. */
export type CapabilityStatus = 'AVAILABLE' | 'INSUFFICIENT_DATA';

export type TrendStatus = 'INCREASING' | 'DECREASING' | 'STABLE' | 'INSUFFICIENT_DATA';

export type ForecastStatus =
  | 'BASELINE_ACTIVE'
  | 'ML_ACTIVE'
  | 'INSUFFICIENT_DATA'
  | 'MODEL_UNAVAILABLE';

/**
 * Suffiency thresholds. Each is a MEASURED quantity compared against a
 * requirement with a stated operational rationale — never an arbitrary
 * percentage.
 */
export const DEMAND_THRESHOLDS = {
  /**
   * A full week of distinct days. Below this, "peak hour" and "day-of-week
   * pattern" cannot be distinguished from "the only day we have data for".
   */
  MIN_DISTINCT_DAYS: 7,
  /** Two full weeks, so every weekday appears at least twice. */
  MIN_DISTINCT_DAYS_FOR_WEEKLY: 14,
  /**
   * Total distinct order events. Below this the mean is dominated by a handful
   * of rows and no rate is stable.
   */
  MIN_EVENTS: 50,
  /**
   * Per-item distinct orders. An item with fewer has no usable per-item rate.
   */
  MIN_EVENTS_PER_ITEM: 10,
} as const;

/**
 * Trend noise floor. |change| below this is reported STABLE rather than a
 * direction: under 5% week-over-week movement is not operationally actionable
 * for menu planning and would mostly reflect noise.
 */
export const TREND_STABLE_THRESHOLD_PERCENT = 5;

export interface SufficiencyCheck {
  name: string;
  required: string;
  observed: string;
  passed: boolean;
  /** Why this threshold exists — surfaced in the API so it is not a magic number. */
  rationale: string;
}

/** Evaluates the evidence against every threshold (pure, unit-tested). */
export function evaluateSufficiency(evidence: ReadinessEvidence): SufficiencyCheck[] {
  return [
    {
      name: 'distinct_days_with_demand',
      required: `>= ${DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS}`,
      observed: String(evidence.distinctDays),
      passed: evidence.distinctDays >= DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS,
      rationale: 'one full week before hour-of-day or trend claims are distinguishable from a single observation day',
    },
    {
      name: 'history_span_days',
      required: `>= ${DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS}`,
      observed: evidence.spanDays.toFixed(3),
      passed: evidence.spanDays >= DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS,
      rationale: 'trend comparison needs two comparable windows inside the observed span',
    },
    {
      name: 'distinct_order_events',
      required: `>= ${DEMAND_THRESHOLDS.MIN_EVENTS}`,
      observed: String(evidence.events),
      passed: evidence.events >= DEMAND_THRESHOLDS.MIN_EVENTS,
      rationale: 'below this the mean is dominated by a few rows and carries no stability',
    },
    {
      name: 'max_events_for_single_item',
      required: `>= ${DEMAND_THRESHOLDS.MIN_EVENTS_PER_ITEM}`,
      observed: String(evidence.maxEventsForSingleItem),
      passed: evidence.maxEventsForSingleItem >= DEMAND_THRESHOLDS.MIN_EVENTS_PER_ITEM,
      rationale: 'per-item rate and forecast need a minimum sample for that item',
    },
  ];
}

/** Gates that require two full weeks of history. */
export function weeklyChecksPass(evidence: ReadinessEvidence): boolean {
  return evidence.distinctDays >= DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS_FOR_WEEKLY;
}

export function allChecksPass(checks: SufficiencyCheck[]): boolean {
  return checks.every((check) => check.passed);
}

export function firstFailedReason(checks: SufficiencyCheck[]): string {
  const failed = checks.filter((check) => !check.passed);
  if (failed.length === 0) return 'all sufficiency checks passed';
  return failed.map((check) => `${check.name}: observed ${check.observed}, required ${check.required}`).join('; ');
}

// --- demand math (pure) --------------------------------------------------------

export interface DemandSplit {
  /** Non-cancelled units — the demand figure used everywhere. */
  netUnits: number;
  completedUnits: number;
  inFlightUnits: number;
  cancelledUnits: number;
  orderedUnits: number;
}

/**
 * Demand split for one order's items, from the authoritative state machine:
 * COMPLETED and CANCELLED are terminal (services/order-status.service.ts), so
 * a cancelled order never becomes fulfilled demand.
 */
export function splitDemand(
  units: { completed: number; inFlight: number; cancelled: number },
): DemandSplit {
  const orderedUnits = units.completed + units.inFlight + units.cancelled;
  return {
    netUnits: units.completed + units.inFlight,
    completedUnits: units.completed,
    inFlightUnits: units.inFlight,
    cancelledUnits: units.cancelled,
    orderedUnits,
  };
}

/** Share of a total, as a percentage rounded to 1dp. 0 when the total is 0. */
export function sharePercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((100 * part) / total * 10) / 10;
}

/** Mean units per order containing the item; null when there are no orders. */
export function unitsPerOrder(netUnits: number, ordersWithItem: number): number | null {
  if (ordersWithItem <= 0) return null;
  return Math.round((netUnits / ordersWithItem) * 100) / 100;
}

/**
 * Trend classification. Returns INSUFFICIENT_DATA unless the caller has
 * already established sufficiency — the function itself never decides that a
 * dataset is adequate; it only classifies a change it is given.
 */
export function classifyTrend(
  recentUnits: number,
  previousUnits: number,
  sufficient: boolean,
): { status: TrendStatus; changePercent: number | null } {
  if (!sufficient) return { status: 'INSUFFICIENT_DATA', changePercent: null };
  if (previousUnits <= 0) return { status: 'INSUFFICIENT_DATA', changePercent: null };

  const changePercent = Math.round(((recentUnits - previousUnits) / previousUnits) * 1000) / 10;
  const magnitude = Math.abs(changePercent);
  if (magnitude < TREND_STABLE_THRESHOLD_PERCENT) return { status: 'STABLE', changePercent };
  return {
    status: changePercent > 0 ? 'INCREASING' : 'DECREASING',
    changePercent,
  };
}

/** Peak UTC hour, or null when there is no data or a tie at the top. */
export function peakHour(buckets: HourBucket[]): HourBucket | null {
  if (buckets.length === 0) return null;
  const sorted = [...buckets].sort((a, b) => b.units - a.units);
  const best = sorted[0];
  const runnerUp = sorted[1];
  if (!best) return null;
  // A tie at the top means no single peak can be named — return null rather
  // than picking an arbitrary winner.
  if (runnerUp && runnerUp.units === best.units) return null;
  return best;
}

// --- projections --------------------------------------------------------------

export interface ItemDemandView {
  foodId: number;
  name: string;
  category: string;
  price: number;
  /** Current catalogue availability — NOT history (see 02-DEMAND-DEFINITION). */
  available: boolean;
  demand: DemandSplit;
  ordersWithItem: number;
  unitsPerOrder: number | null;
  revenueExGst: number;
  /** Share of all net units — denominator stated in the response metadata. */
  unitSharePercent: number;
  orderSharePercent: number;
  demandStatus: 'HAS_DEMAND' | 'NO_RECORDED_DEMAND';
  /** Per-item sufficiency, so a zero-sales item is never shown as "zero demand forecast". */
  forecastStatus: ForecastStatus;
  forecastReason: string;
}

export interface CategoryDemandView {
  category: string;
  netUnits: number;
  ordersWithItem: number;
  revenueExGst: number;
  unitSharePercent: number;
}

export interface MenuDemandResponse {
  generatedAt: string;
  totals: {
    netUnits: number;
    completedUnits: number;
    inFlightUnits: number;
    cancelledUnits: number;
    orderedUnits: number;
    revenueExGst: number;
    menuItems: number;
    itemsWithDemand: number;
    itemsWithoutDemand: number;
  };
  denominators: {
    unitShare: 'net units across all menu items with recorded demand';
    orderShare: 'distinct non-cancelled orders containing the item, over all such orders';
    revenueShare: 'Σ item subtotal ex-GST over non-cancelled orders';
  };
  items: ItemDemandView[];
  categories: CategoryDemandView[];
  /** Units whose menu row was deleted — reported, never merged. */
  unattributed: UnattributedDemand[];
  readiness: {
    status: CapabilityStatus;
    evidence: ReadinessEvidence;
    checks: SufficiencyCheck[];
    trend: { status: TrendStatus; changePercent: number | null; reason: string };
    peakPeriod: {
      status: CapabilityStatus;
      bucketsUtc: HourBucket[];
      peakHourUtc: number | null;
      reason: string;
    };
    dayOfWeek: {
      status: CapabilityStatus;
      buckets: DayOfWeekBucket[];
      reason: string;
    };
    forecast: { status: ForecastStatus; reason: string };
    notes: string[];
  };
  integrity: {
    /** Items whose name/category/price are structurally unusable. */
    invalidCapacityOrPriceItems: number;
    duplicateNames: string[];
  };
}

const TIMEZONE_NOTE =
  'This application configures no restaurant timezone, so all time buckets are UTC. Bucketing local time would require a timezone setting that does not exist.';

const ORDER_HAS_NO_TIMESTAMP_NOTE =
  'Order rows carry no timestamps (no createdAt column). Order instants are recovered from ORDER_CREATED Notification events, which record the event publish time, not an order creation time.';

/** Projects one row into the public view (pure). */
export function projectItem(
  row: ItemDemandRow,
  totals: { netUnits: number; orders: number },
  sufficientForItem: boolean,
): ItemDemandView {
  const demand = splitDemand({
    completed: row.completedUnits,
    inFlight: row.inFlightUnits,
    cancelled: row.cancelledUnits,
  });
  const hasDemand = demand.netUnits > 0;

  return {
    foodId: row.id,
    name: row.name,
    category: row.category,
    price: centsToNumber(row.priceCents),
    available: row.available,
    demand,
    ordersWithItem: row.ordersWithItem,
    unitsPerOrder: unitsPerOrder(demand.netUnits, row.ordersWithItem),
    revenueExGst: centsToNumber(row.revenueExGstCents),
    unitSharePercent: sharePercent(demand.netUnits, totals.netUnits),
    orderSharePercent: sharePercent(row.ordersWithItem, totals.orders),
    demandStatus: hasDemand ? 'HAS_DEMAND' : 'NO_RECORDED_DEMAND',
    forecastStatus: hasDemand && sufficientForItem ? 'BASELINE_ACTIVE' : 'INSUFFICIENT_DATA',
    forecastReason: hasDemand
      ? sufficientForItem
        ? 'sufficient per-item history for a baseline estimate'
        : `only ${row.ordersWithItem} recorded order(s) for this item, below the ${DEMAND_THRESHOLDS.MIN_EVENTS_PER_ITEM} required`
      : 'no recorded demand for this item — absence of sales is not evidence of demand',
  };
}

/**
 * GET /menu/demand — the aggregate. Never throws on thin data: it degrades by
 * returning INSUFFICIENT_DATA per capability instead of failing.
 */
export async function getMenuDemand(): Promise<MenuDemandResponse> {
  const [rows, unattributed, evidence] = await Promise.all([
    listItemDemand(),
    listUnattributedDemand(),
    getReadinessEvidence(),
  ]);

  const checks = evaluateSufficiency(evidence);
  const sufficient = allChecksPass(checks);
  const insufficientReason = firstFailedReason(checks);
  const weeklySufficient = sufficient && weeklyChecksPass(evidence);

  const totalNetUnits = rows.reduce((sum, row) => sum + row.completedUnits + row.inFlightUnits, 0);
  const totalOrdersWithItem = rows.reduce((sum, row) => sum + row.ordersWithItem, 0);
  const totals = { netUnits: totalNetUnits, orders: totalOrdersWithItem };

  const items = rows.map((row) =>
    projectItem(row, totals, row.ordersWithItem >= DEMAND_THRESHOLDS.MIN_EVENTS_PER_ITEM),
  );

  // If the global readiness gate is closed, per-item forecasts must also be
  // withheld. This prevents displaying "BASELINE_ACTIVE" for individual items
  // when the system has refused to produce any forecast (e.g. distinctDays < 7).
  if (!sufficient) {
    for (const item of items) {
      item.forecastStatus = 'INSUFFICIENT_DATA';
      item.forecastReason = 'global readiness gate withheld forecast';
    }
  }

  const categoryMap = new Map<string, CategoryDemandView>();
  for (const item of items) {
    const existing = categoryMap.get(item.category);
    if (existing) {
      existing.netUnits += item.demand.netUnits;
      existing.ordersWithItem += item.ordersWithItem;
      existing.revenueExGst += item.revenueExGst;
    } else {
      categoryMap.set(item.category, {
        category: item.category,
        netUnits: item.demand.netUnits,
        ordersWithItem: item.ordersWithItem,
        revenueExGst: item.revenueExGst,
        unitSharePercent: 0,
      });
    }
  }
  const categories = [...categoryMap.values()]
    .map((entry) => ({
      ...entry,
      revenueExGst: Math.round(entry.revenueExGst * 100) / 100,
      unitSharePercent: sharePercent(entry.netUnits, totalNetUnits),
    }))
    .sort((a, b) => b.netUnits - a.netUnits || a.category.localeCompare(b.category));

  const totalsCompleted = rows.reduce((sum, row) => sum + row.completedUnits, 0);
  const totalsInFlight = rows.reduce((sum, row) => sum + row.inFlightUnits, 0);
  const totalsCancelled = rows.reduce((sum, row) => sum + row.cancelledUnits, 0);

  // Hourly/day-of-week queries are skipped entirely when the gate fails —
  // not run "just in case" — so no consumer can mistake an artefact of a single
  // day for a demand pattern.
  const hours = sufficient ? await listDemandByHourUtc() : [];
  const days = weeklySufficient ? await listDemandByDayOfWeek() : [];
  const peak = sufficient ? peakHour(hours) : null;

  const nameCounts = new Map<string, number>();
  for (const row of rows) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
  const duplicateNames = [...nameCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([name]) => name);

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      netUnits: totalsCompleted + totalsInFlight,
      completedUnits: totalsCompleted,
      inFlightUnits: totalsInFlight,
      cancelledUnits: totalsCancelled,
      orderedUnits: totalsCompleted + totalsInFlight + totalsCancelled,
      revenueExGst: Math.round(rows.reduce((sum, row) => sum + row.revenueExGstCents, 0)) / 100,
      menuItems: rows.length,
      itemsWithDemand: items.filter((item) => item.demandStatus === 'HAS_DEMAND').length,
      itemsWithoutDemand: items.filter((item) => item.demandStatus === 'NO_RECORDED_DEMAND').length,
    },
    denominators: {
      unitShare: 'net units across all menu items with recorded demand',
      orderShare: 'distinct non-cancelled orders containing the item, over all such orders',
      revenueShare: 'Σ item subtotal ex-GST over non-cancelled orders',
    },
    items,
    categories,
    unattributed,
    readiness: {
      status: sufficient ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
      evidence,
      checks,
      trend: {
        status: 'INSUFFICIENT_DATA',
        changePercent: null,
        reason: insufficientReason,
      },
      peakPeriod: {
        status: sufficient ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
        bucketsUtc: hours,
        peakHourUtc: peak?.hourUtc ?? null,
        reason: sufficient
          ? 'hourly buckets computed from ORDER_CREATED event timestamps (UTC)'
          : insufficientReason,
      },
      dayOfWeek: {
        status: weeklySufficient ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
        buckets: days,
        reason: weeklySufficient
          ? 'day-of-week buckets computed from ORDER_CREATED event timestamps (UTC)'
          : `${insufficientReason}; weekly patterns additionally require >= ${DEMAND_THRESHOLDS.MIN_DISTINCT_DAYS_FOR_WEEKLY} distinct days`,
      },
      forecast: {
        status: 'INSUFFICIENT_DATA',
        reason: `No forecast is produced. ${insufficientReason}. Order rows carry no timestamps, and event-derived history is too thin to estimate a rate.`,
      },
      notes: [
        ORDER_HAS_NO_TIMESTAMP_NOTE,
        TIMEZONE_NOTE,
        'Demand is net of cancellations; ordered, in-flight, completed and cancelled quantities are reported separately and never combined silently.',
        'Revenue is item subtotal EX-GST. It is reported for context and is not treated as demand.',
        'Item availability is CURRENT catalogue state. There is no availability history, so an item with no sales is reported as NO_RECORDED_DEMAND rather than zero demand.',
      ],
    },
    integrity: {
      invalidCapacityOrPriceItems: rows.filter(
        (row) => row.priceCents < 0 || !Number.isFinite(row.priceCents),
      ).length,
      duplicateNames,
    },
  };
}

/**
 * GET /menu/demand/:foodId — single-item view. Returns the item inside the same
 * readiness envelope so the UI cannot display an item-level forecast that the
 * aggregate view would refuse to show.
 */
export async function getItemDemand(foodId: number): Promise<{
  item: ItemDemandView | null;
  readiness: MenuDemandResponse['readiness'];
  generatedAt: string;
}> {
  const response = await getMenuDemand();
  const item = response.items.find((candidate) => candidate.foodId === foodId) ?? null;
  return {
    item,
    readiness: response.readiness,
    generatedAt: response.generatedAt,
  };
}