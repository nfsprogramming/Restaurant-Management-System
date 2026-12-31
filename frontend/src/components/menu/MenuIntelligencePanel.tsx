import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../api/client';
import {
  getMenuDemand,
  type ItemDemandView,
  type MenuDemandResponse,
  type ReadinessEnvelope,
} from '../../api/menuDemand';
import { formatINR } from '../../utils/currency';
import { useRealtimeChannel } from '../../realtime/realtime-provider';

/**
 * MENU INTELLIGENCE panel (Novelty 5).
 *
 * Design rules enforced here:
 *  - Never render a forecast that the backend refused to produce. An
 *    INSUFFICIENT_DATA capability is shown as a labelled absence WITH the
 *    reason and the observed-vs-required numbers.
 *  - Never communicate status by colour alone; trend arrows always ship with a
 *    word (INCREASING / DECREASING / STABLE / INSUFFICIENT_DATA).
 *  - Distinguish demand from availability: an item that never sold is
 *    "no recorded demand", never "zero demand forecast".
 *  - Distinguish units from orders from revenue everywhere.
 *
 * Realtime: refresh is DEBOUNCED (FORECAST_REFRESH_DEBOUNCE_MS). Orders arrive in
 * bursts during service; recomputing on every event would thrash the panel and
 * make the numbers unreadable. Forecasts are NOT recomputed per order — the
 * backend derives them from history windows, so a short debounce is enough.
 */

/** Controlled refresh: orders invalidate demand, but not faster than this. */
export const FORECAST_REFRESH_DEBOUNCE_MS = 30_000;

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function trendWord(status: string): string {
  switch (status) {
    case 'INCREASING':
      return 'Increasing';
    case 'DECREASING':
      return 'Decreasing';
    case 'STABLE':
      return 'Stable';
    default:
      return 'Insufficient data';
  }
}

function trendMark(status: string): string {
  switch (status) {
    case 'INCREASING':
      return '↑';
    case 'DECREASING':
      return '↓';
    case 'STABLE':
      return '→';
    default:
      return '–';
  }
}

export function MenuIntelligencePanel() {
  const [data, setData] = useState<MenuDemandResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

  const load = useCallback(() => {
    getMenuDemand()
      .then((response) => {
        setData(response);
        setError(null);
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Debounced realtime invalidation — see FORECAST_REFRESH_DEBOUNCE_MS.
  // `orders` is the channel that actually fires when demand changes; there is
  // no dedicated `menu` invalidation channel in the existing bus, and adding
  // one for a read-only panel would be unjustified scope.
  const timerRef = useRef<number | undefined>(undefined);
  const schedule = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(load, FORECAST_REFRESH_DEBOUNCE_MS);
  }, [load]);

  useRealtimeChannel('orders', schedule);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const categories = useMemo(() => data?.categories ?? [], [data]);
  const visibleItems = useMemo(() => {
    const items = data?.items ?? [];
    return categoryFilter ? items.filter((item) => item.category === categoryFilter) : items;
  }, [data, categoryFilter]);
  const selectedItem: ItemDemandView | null = useMemo(
    () => visibleItems.find((item) => item.foodId === selected) ?? null,
    [visibleItems, selected],
  );

  if (loading) return <p className="mi-loading">Loading menu intelligence…</p>;
  if (error) {
    return (
      <p className="mi-error" role="alert">
        {error}
      </p>
    );
  }
  if (!data) return null;

  const { totals, readiness } = data;

  return (
    <section className="mi" aria-label="Menu intelligence">
      <header className="mi__head">
        <div>
          <h2 className="mi__title">Menu intelligence</h2>
          <p className="mi__sub">
            Demand analytics from real orders. Forecasts appear only when history supports them.
          </p>
        </div>
        <div className="mi__totals" aria-label="Demand totals">
          <span className="mi__total">
            <span className="mi__total-value">{totals.netUnits}</span>
            <span className="mi__total-label">net units</span>
          </span>
          <span className="mi__total">
            <span className="mi__total-value">{totals.completedUnits}</span>
            <span className="mi__total-label">completed</span>
          </span>
          <span className="mi__total">
            <span className="mi__total-value">{totals.inFlightUnits}</span>
            <span className="mi__total-label">in flight</span>
          </span>
          <span className="mi__total">
            <span className="mi__total-value">{totals.cancelledUnits}</span>
            <span className="mi__total-label">cancelled</span>
          </span>
          <span className="mi__total">
            <span className="mi__total-value">{formatINR(totals.revenueExGst)}</span>
            <span className="mi__total-label">revenue ex-GST</span>
          </span>
        </div>
      </header>

      <ReadinessPanel readiness={readiness} />

      {categories.length > 1 && (
        <div className="mi__filters" role="group" aria-label="Filter by category">
          <button
            type="button"
            className={`mi__chip ${categoryFilter === null ? 'mi__chip--on' : ''}`}
            aria-pressed={categoryFilter === null}
            onClick={() => setCategoryFilter(null)}
          >
            All categories
          </button>
          {categories.map((category) => (
            <button
              key={category.category}
              type="button"
              className={`mi__chip ${categoryFilter === category.category ? 'mi__chip--on' : ''}`}
              aria-pressed={categoryFilter === category.category}
              onClick={() => setCategoryFilter(category.category)}
            >
              {category.category} ({category.unitSharePercent}%)
            </button>
          ))}
        </div>
      )}

      {selectedItem && (
        <ItemDetail item={selectedItem} readiness={readiness} onClose={() => setSelected(null)} />
      )}

      <table className="mi__table">
        <caption className="mi__caption">
          Item demand. Unit share is {data.denominators.unitShare}.
        </caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Category</th>
            <th scope="col">Net units</th>
            <th scope="col">Orders</th>
            <th scope="col">Cancelled</th>
            <th scope="col">Unit share</th>
            <th scope="col">Availability</th>
            <th scope="col">Forecast</th>
          </tr>
        </thead>
        <tbody>
          {visibleItems.map((item) => (
            <tr key={item.foodId}>
              <th scope="row">
                <button
                  type="button"
                  className="mi__link"
                  onClick={() => setSelected(item.foodId)}
                  aria-label={`Show demand detail for ${item.name}`}
                >
                  {item.name}
                </button>
              </th>
              <td>{item.category}</td>
              <td>{item.demand.netUnits}</td>
              <td>{item.ordersWithItem}</td>
              <td>{item.demand.cancelledUnits}</td>
              <td>{item.unitSharePercent}%</td>
              <td>
                {/* Availability is current catalogue state, never inferred demand. */}
                <span className={item.available ? 'mi__avail' : 'mi__unavail'}>
                  {item.available ? 'Listed' : 'Unlisted'}
                </span>
              </td>
              <td>
                <span className={`mi__fc mi__fc--${item.forecastStatus.toLowerCase()}`}>
                  {item.forecastStatus === 'BASELINE_ACTIVE' ? 'Baseline' : 'Unavailable'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {data.unattributed.length > 0 && (
        <p className="mi__note">
          {data.unattributed.reduce((sum, row) => sum + row.units, 0)} unit(s) of demand belong to
          menu items that have since been deleted and are reported separately rather than merged.
        </p>
      )}

      {readiness.notes.map((note) => (
        <p className="mi__note" key={note}>
          {note}
        </p>
      ))}
    </section>
  );
}

/**
 * Data-readiness panel. This is the honest centrepiece: it shows what was
 * measured, what is required, and which capabilities are therefore withheld.
 */
function ReadinessPanel({ readiness }: { readiness: ReadinessEnvelope }) {
  const sufficient = readiness.status === 'AVAILABLE';
  return (
    <div className={`mi__readiness ${sufficient ? 'mi__readiness--ok' : 'mi__readiness--thin'}`}>
      <p className="mi__readiness-head">
        <strong>
          {sufficient
            ? 'Forecast eligible — history is sufficient'
            : 'Forecast withheld — insufficient order history'}
        </strong>
        <span className="mi__readiness-sub">
          {' '}
          {readiness.evidence.distinctDays} distinct day(s), {readiness.evidence.events} order
          event(s), {readiness.evidence.spanDays.toFixed(3)} day span
        </span>
      </p>

      <table className="mi__checks">
        <caption className="mi__caption">Measured vs required</caption>
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">Observed</th>
            <th scope="col">Required</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {readiness.checks.map((check) => (
            <tr key={check.name}>
              <th scope="row" title={check.rationale}>
                {check.name.replace(/_/g, ' ')}
              </th>
              <td>{check.observed}</td>
              <td>{check.required.replace('>= ', '≥ ')}</td>
              <td>{check.passed ? 'Pass' : 'Fail'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="mi__capabilities">
        <Capability
          label="Trend"
          status={readiness.trend.status}
          detail={
            readiness.trend.changePercent === null
              ? readiness.trend.reason
              : `${trendMark(readiness.trend.status)} ${trendWord(readiness.trend.status)} (${readiness.trend.changePercent > 0 ? '+' : ''}${readiness.trend.changePercent}%)`
          }
        />
        <Capability
          label="Peak period"
          status={readiness.peakPeriod.status}
          detail={
            readiness.peakPeriod.peakHourUtc === null
              ? readiness.peakPeriod.reason
              : `Busiest observed hour: ${String(readiness.peakPeriod.peakHourUtc).padStart(2, '0')}:00 UTC`
          }
        />
        <Capability
          label="Day of week"
          status={readiness.dayOfWeek.status}
          detail={
            readiness.dayOfWeek.buckets.length > 0
              ? readiness.dayOfWeek.buckets
                  .map((bucket) => `${DAY_NAMES[bucket.dayOfWeek]}: ${bucket.units}`)
                  .join(' · ')
              : readiness.dayOfWeek.reason
          }
        />
        <Capability label="Forecast" status={readiness.forecast.status} detail={readiness.forecast.reason} />
      </ul>
    </div>
  );
}

function Capability({ label, status, detail }: { label: string; status: string; detail: string }) {
  const ok = status === 'AVAILABLE' || status === 'BASELINE_ACTIVE' || status === 'ML_ACTIVE';
  return (
    <li className={`mi__cap ${ok ? 'mi__cap--ok' : 'mi__cap--thin'}`}>
      <span className="mi__cap-label">
        <span aria-hidden="true">{ok ? '✓' : '–'}</span> {label}
      </span>
      <span className="mi__cap-status">{ok ? 'Available' : 'Insufficient data'}</span>
      <span className="mi__cap-detail">{detail}</span>
    </li>
  );
}

function ItemDetail({
  item,
  readiness,
  onClose,
}: {
  item: ItemDemandView;
  readiness: ReadinessEnvelope;
  onClose: () => void;
}) {
  return (
    <div className="mi__detail" role="group" aria-label={`${item.name} demand detail`}>
      <header className="mi__detail-head">
        <h3 className="mi__detail-title">{item.name}</h3>
        <button type="button" className="mi__link" onClick={onClose}>
          Close
        </button>
      </header>

      <dl className="mi__facts">
        <div>
          <dt>Net demand</dt>
          <dd>
            {item.demand.netUnits} unit{item.demand.netUnits === 1 ? '' : 's'} across{' '}
            {item.ordersWithItem} order(s)
          </dd>
        </div>
        <div>
          <dt>Ordered vs completed</dt>
          <dd>
            {item.demand.orderedUnits} ordered · {item.demand.completedUnits} completed ·{' '}
            {item.demand.inFlightUnits} in flight · {item.demand.cancelledUnits} cancelled
          </dd>
        </div>
        <div>
          <dt>Units per order</dt>
          <dd>{item.unitsPerOrder === null ? 'no orders recorded' : item.unitsPerOrder}</dd>
        </div>
        <div>
          <dt>Revenue contribution</dt>
          <dd>
            {formatINR(item.revenueExGst)}{' '}
            <span className="mi__muted">(ex-GST, context only — not demand)</span>
          </dd>
        </div>
        <div>
          <dt>Trend</dt>
          <dd>
            <span aria-hidden="true">{trendMark(readiness.trend.status)}</span>{' '}
            {trendWord(readiness.trend.status)}
          </dd>
        </div>
        <div>
          <dt>Forecast</dt>
          <dd>
            {item.forecastStatus === 'INSUFFICIENT_DATA'
              ? `Unavailable — ${item.forecastReason}`
              : 'Baseline estimate available'}
          </dd>
        </div>
      </dl>
    </div>
  );
}