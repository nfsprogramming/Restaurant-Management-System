import { getOrderFlow } from '../../api/flow';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useTicker } from '../../hooks/useTicker';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import {
  FLOW_STAGE_LABELS,
  formatFlowClock,
  formatFlowDuration,
  formatFlowTime,
  stageSeconds,
  stageStatusIcon,
  stageStatusLabel,
  stageStatusTone,
} from '../../utils/orderFlow';
import { Badge, Panel } from '../ui/Cards';
import { IconAlert } from '../ui/Icons';
import type { FlowTimelineNode } from '../../api/flow-types';

/**
 * ORDER FLOW panel (Novelty 3 §36) — embedded in the order detail page.
 * Timeline of the REAL recorded lifecycle (missing events render as "—", no
 * invented times), per-stage durations with text+icon status (never color
 * alone), the deterministic primary bottleneck with its evidence, and any
 * data-quality notices. Live stage timers are computed from the server's
 * authoritative stage-start instant (§17) and tick client-side.
 */

const POLL_MS = 10_000;

const NODE_LABELS: Record<FlowTimelineNode, string> = {
  CREATED: 'Created',
  PREPARING: 'Preparation started',
  READY: 'Ready',
  SERVED: 'Served',
  COMPLETED: 'Completed',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
};

const STAGE_ORDER = ['queue', 'preparation', 'serving', 'settlement'] as const;

export function OrderFlowPanel({ orderId }: { orderId: string }) {
  const flow = useAsync(() => getOrderFlow(orderId));
  usePolling(flow.refetch, POLL_MS);
  useRealtimeChannel('orders', flow.refetch);
  const tickerNow = useTicker(1000);
  const fetchedAtMs = flow.data ? Date.parse(flow.data.generatedAt) : Number.NaN;
  const sinceFetchSec = Number.isNaN(fetchedAtMs) ? 0 : Math.max(0, (tickerNow - fetchedAtMs) / 1000);

  if (flow.loading && !flow.data) {
    return (
      <Panel title="Order flow" subtitle="Loading lifecycle…">
        <p className="text-meta">Reading recorded lifecycle events…</p>
      </Panel>
    );
  }
  if (flow.error && !flow.data) {
    return (
      <Panel title="Order flow">
        <p className="text-meta">Flow analysis is unavailable for this order right now — the order itself is unaffected.</p>
      </Panel>
    );
  }
  const data = flow.data;
  if (!data) return null;

  const sortedStages = [...data.stages].sort(
    (a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage),
  );

  return (
    <Panel
      title="Order flow"
      subtitle={
        data.totalDurationSeconds !== null
          ? `Total recorded lifecycle: ${formatFlowDuration(data.totalDurationSeconds)}`
          : 'Total lifecycle unknown — waiting for terminal events'
      }
    >
      <div className="ofl-detail">
        <ol className="ofl-timeline" aria-label="Recorded lifecycle timeline">
          {data.timeline.map((node) => (
            <li key={node.node} className={node.at ? 'ofl-timeline__node' : 'ofl-timeline__node ofl-timeline__node--missing'}>
              <span className="ofl-timeline__dot" aria-hidden="true" />
              <span className="ofl-timeline__label">{NODE_LABELS[node.node]}</span>
              <span className="ofl-timeline__time">{formatFlowTime(node.at)}</span>
            </li>
          ))}
        </ol>

        <div className="ofl-stages" role="list" aria-label="Stage durations">
          {sortedStages.map((stage) => {
            const seconds = stageSeconds(stage);
            const display = stage.isCurrent && seconds !== null ? formatFlowClock(seconds + sinceFetchSec) : formatFlowDuration(seconds);
            return (
              <div key={stage.stage} role="listitem" className={`ofl-stage ofl-stage--${stage.status.toLowerCase()}`}>
                <span className="ofl-stage__head">
                  <strong>{FLOW_STAGE_LABELS[stage.stage]}</strong>
                  {stage.isCurrent && <Badge tone="warm">Current</Badge>}
                </span>
                <span className="ofl-stage__value">
                  <Badge tone={stageStatusTone(stage.status)}>
                    {stageStatusIcon(stage.status)} {stageStatusLabel(stage.status)}
                  </Badge>
                  <span className="ofl-stage__seconds" aria-label={`${FLOW_STAGE_LABELS[stage.stage]}: ${display}`}>
                    {display}
                  </span>
                </span>
                {stage.basis === 'PERCENTILE' && stage.status !== 'NORMAL' && stage.status !== 'NOT_AVAILABLE' && (
                  <span className="text-meta">vs historical percentiles</span>
                )}
                {stage.basis === 'THRESHOLD' && stage.status !== 'NORMAL' && stage.status !== 'NOT_AVAILABLE' && (
                  <span className="text-meta">vs documented operational threshold</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {data.primaryBottleneck && data.primaryBottleneck.status !== 'NORMAL' && (
        <div className="ofl-bottleneck" role="status">
          <IconAlert width={16} height={16} />
          <span>
            Primary bottleneck: <strong>{FLOW_STAGE_LABELS[data.primaryBottleneck.stage]}</strong> —{' '}
            {formatFlowDuration(data.primaryBottleneck.seconds)}
            {data.primaryBottleneck.basis === 'PERCENTILE' ? ' (above the historical P75/P90 for recorded orders)' : ''}
          </span>
        </div>
      )}

      <ul className="ofl-explanations">
        {data.explanations.map((explanation) => (
          <li key={explanation.feature}>{explanation.text}</li>
        ))}
      </ul>

      {data.dataQualityFlags.length > 0 && (
        <ul className="ofl-notes">
          {data.dataQualityFlags.map((flag) => (
            <li key={flag}>Data quality: {flag}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
