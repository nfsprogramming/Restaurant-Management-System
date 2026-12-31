import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { getKitchenLoad } from '../../api/kitchen';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { formatAge, chartGeometry, pressureTone, uncertaintyTone } from '../../utils/kitchenLoad';
import { Badge, Panel } from '../ui/Cards';
import { Button, StateBlock } from '../ui/Button';
import { IconChevronRight, IconInbox, IconRefresh } from '../ui/Icons';

/**
 * Predictive kitchen load (Novelty 2) — current load, baseline-v1 prediction
 * timeline, uncertainty and evidence explanations, straight from
 * GET /api/v1/kitchen/load. Every number shown is server-computed: the panel
 * has no local math beyond SVG scaling, and it NEVER invents a value when the
 * backend reports a degradation — notes and UNAVAILABLE uncertainty are shown
 * verbatim instead.
 *
 * Refresh strategy (docs/novelty-2 — prediction refresh ≠ model retraining):
 *   - realtime invalidation: kitchen/order events → DEBOUNCED refetch (2 s),
 *     so an order burst cannot cause a prediction storm;
 *   - periodic refresh every 60 s because predictions go stale with time.
 */

const REFRESH_DEBOUNCE_MS = 2000;
const POLL_INTERVAL_MS = 60_000;

const CHART_WIDTH = 340;
const CHART_HEIGHT = 132;

export function PredictiveLoadPanel() {
  const load = useAsync(() => getKitchenLoad());
  const debounceRef = useRef<number | null>(null);

  const scheduleRefresh = () => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      load.refetch();
    }, REFRESH_DEBOUNCE_MS);
  };

  useEffect(
    () => () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  usePolling(load.refetch, POLL_INTERVAL_MS);
  useRealtimeChannel('kitchen', scheduleRefresh);
  useRealtimeChannel('orders', scheduleRefresh);

  if (load.loading && !load.data) {
    return (
      <Panel title="Predictive kitchen load" subtitle="Loading prediction…">
        <div className="kpl-skeleton" aria-hidden="true" />
      </Panel>
    );
  }

  if (load.error && !load.data) {
    return (
      <Panel title="Predictive kitchen load">
        <StateBlock
          icon={<IconInbox width={26} height={26} />}
          title="Prediction unavailable"
          description="The current kitchen status is still available on the kitchen board."
          action={
            <div className="kpl-error-actions">
              <Button variant="secondary" size="sm" onClick={load.refetch}>
                <IconRefresh width={14} height={14} />
                Retry
              </Button>
              <Link className="link-arrow" to="/kitchen">
                Open kitchen board <IconChevronRight width={14} height={14} />
              </Link>
            </div>
          }
        />
      </Panel>
    );
  }

  const data = load.data;
  if (!data) return null;

  const geometry = chartGeometry(
    data.current.loadPercent,
    data.prediction,
    CHART_WIDTH,
    CHART_HEIGHT,
  );
  const { points, gridLines, maxPercent, plot } = geometry;
  // The band is drawn only when EVERY horizon carries a range — the backend
  // computes ranges per horizon from the same dispersion, so partial ranges
  // are not a real state, and a partial polygon would imply false precision.
  const bandPoints = points.filter((point) => point.lowY !== null && point.highY !== null);
  const hasBand = bandPoints.length === points.length && points.length > 1;
  const bandPath = hasBand
    ? `${bandPoints.map((point) => `${point.x},${point.highY}`).join(' ')} ${bandPoints
        .slice()
        .reverse()
        .map((point) => `${point.x},${point.lowY}`)
        .join(' ')}`
    : null;

  const axisLabels = ['Now', ...data.prediction.map((h) => `+${h.horizonMinutes}m`)];

  return (
    <Panel
      title="Predictive kitchen load"
      subtitle={`Updated ${formatAge(ageSecondsFrom(data.generatedAt))} · server model ${data.model.version}`}
      actions={
        <Button variant="secondary" size="sm" onClick={load.refetch} aria-label="Refresh prediction">
          <IconRefresh width={14} height={14} />
        </Button>
      }
    >
      <div className="kpl">
        <div className="kpl-now">
          <div className="kpl-now__value" aria-label={`Current kitchen load ${data.current.loadPercent} percent`}>
            {data.current.loadPercent}
            <span className="kpl-now__unit">%</span>
          </div>
          <div className="kpl-now__meta">
            <span className="kpl-now__label">Current load</span>
            <Badge tone={pressureTone(data.current.pressure)}>{data.current.pressure}</Badge>
            <span className="text-meta">
              {data.current.workloadItems} items · {data.current.activeOrders} active orders
            </span>
          </div>
          <div className="kpl-now__forecast">
            <span className="text-meta">Expected pressure</span>
            <Badge tone={pressureTone(pressureAtMax(data))}>{pressureAtMax(data)}</Badge>
          </div>
        </div>

        <svg
          className="kpl-chart"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          role="img"
          aria-label={chartAriaLabel(data)}
        >
          {gridLines.map((value) => {
            const y = plot.bottom - (plot.bottom - plot.top) * (value / maxPercent);
            return (
              <g key={value}>
                <line x1={plot.left} x2={plot.right} y1={y} y2={y} className="kpl-chart__grid" />
                <text x={4} y={y + 3} className="kpl-chart__tick">
                  {value}
                </text>
              </g>
            );
          })}
          {bandPath && <polygon points={bandPath} className="kpl-chart__band" />}
          <polyline
            points={points.map((point) => `${point.x},${point.y}`).join(' ')}
            className="kpl-chart__line"
          />
          {points.map((point, index) => (
            <circle
              key={`${point.horizonMinutes}-${index}`}
              cx={point.x}
              cy={point.y}
              r={index === 0 ? 4 : 3}
              className={`kpl-chart__dot${index === 0 ? ' kpl-chart__dot--now' : ''}`}
            />
          ))}
          {axisLabels.map((label, index) => (
            <text
              key={label}
              x={points[index]?.x ?? plot.left}
              y={CHART_HEIGHT - 6}
              textAnchor={index === 0 ? 'start' : 'middle'}
              className="kpl-chart__axis"
            >
              {label}
            </text>
          ))}
        </svg>

        <ul className="kpl-rows">
          {data.prediction.map((horizon) => (
            <li key={horizon.horizonMinutes} className="kpl-row">
              <span className="kpl-row__horizon">+{horizon.horizonMinutes} min</span>
              <span className="kpl-row__value">
                {horizon.predictedLoadPercent}%
                {horizon.rangeLoadPercent && (
                  <span className="kpl-row__range">
                    {' '}
                    ({horizon.rangeLoadPercent[0]}–{horizon.rangeLoadPercent[1]})
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="kpl-uncertainty">
          <span className="text-meta">Uncertainty at +{data.uncertainty.horizonMinutes} min</span>
          <Badge tone={uncertaintyTone(data.uncertainty.level)}>{data.uncertainty.level}</Badge>
        </div>

        <div className="kpl-why">
          <h4 className="kpl-why__title">Why this prediction?</h4>
          <ul className="kpl-why__list">
            {data.explanations.map((explanation) => (
              <li key={explanation.feature}>
                <strong>{explanation.label}</strong>
                <span className="kpl-why__evidence">{explanation.evidence}</span>
                <span className="kpl-why__effect">{explanation.effect}</span>
              </li>
            ))}
          </ul>
        </div>

        {data.notes.length > 0 && (
          <ul className="kpl-notes">
            {data.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}

        <footer className="kpl-footer">
          <span className="text-meta">
            Model {data.model.version} · source {data.model.source} · ML {data.model.mlStatus.replace('_', ' ')}
          </span>
          <span className="text-meta">
            Data {data.dataFreshness.lastEventAt ? formatAge(data.dataFreshness.ageSeconds) : 'no events yet'}
          </span>
        </footer>
      </div>
    </Panel>
  );
}

function ageSecondsFrom(generatedAt: string): number | null {
  const parsed = Date.parse(generatedAt);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, Math.round((Date.now() - parsed) / 1000));
}

function pressureAtMax(data: { prediction: Array<{ predictedLoadPercent: number }> }): string {
  const furthest = data.prediction[data.prediction.length - 1];
  const percent = furthest?.predictedLoadPercent ?? 0;
  if (percent >= 85) return 'HIGH';
  if (percent >= 60) return 'ELEVATED';
  return 'LOW';
}

function chartAriaLabel(data: {
  current: { loadPercent: number };
  prediction: Array<{ horizonMinutes: number; predictedLoadPercent: number }>;
}): string {
  const parts = [`Current load ${data.current.loadPercent} percent`];
  for (const horizon of data.prediction) {
    parts.push(`+${horizon.horizonMinutes} minutes ${horizon.predictedLoadPercent} percent`);
  }
  return `Predicted kitchen load timeline: ${parts.join(', ')}`;
}
