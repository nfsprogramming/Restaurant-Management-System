import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFlowSummary } from '../../api/flow';
import type { FlowSummaryParams } from '../../api/flow-types';
import { getKitchenLoad } from '../../api/kitchen';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useTicker } from '../../hooks/useTicker';
import { useRealtime, useRealtimeChannel } from '../../realtime/realtime-provider';
import { pressureTone } from '../../utils/kitchenLoad';
import {
  FLOW_STAGE_LABELS_SHORT,
  formatFlowClock,
  formatFlowDuration,
  stageStatusIcon,
  stageStatusLabel,
  stageStatusTone,
} from '../../utils/orderFlow';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Badge, PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { IconAlert, IconClock, IconInbox, IconRefresh } from '../../components/ui/Icons';
import type { FlowStage } from '../../api/flow-types';
import type { RealtimeConnectionState } from '../../realtime/realtime-types';

/**
 * ORDER FLOW INTELLIGENCE (Novelty 3 §19) — where orders spend their time and
 * which stage holds the largest recorded delay. Every value is server-computed
 * from real lifecycle events; the UI never invents a duration, percentage or
 * status. Filters are SERVER-side (status/stage/minSeconds are the dimensions
 * the data model actually supports — no branch/station exists).
 *
 * Realtime (§16/§18): refetch on meaningful state changes (order/kitchen
 * events) + a 30 s floor; the LIVE badge tracks the actual connection state,
 * degrades to "Reconnecting — data may be outdated" instead of lying, and a
 * recovered connection triggers an authoritative reconcile refetch.
 */

const STATUS_FILTERS = ['PENDING', 'PREPARING', 'READY', 'SERVED'] as const;
const STAGE_FILTERS: FlowStage[] = ['queue', 'preparation', 'serving', 'settlement'];
const POLL_MS = 30_000;

export default function FlowPage() {
  const { connectionState } = useRealtime();
  const [statusFilter, setStatusFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [minSeconds, setMinSeconds] = useState('');

  const params: FlowSummaryParams = {
    status: (STATUS_FILTERS as readonly string[]).includes(statusFilter)
      ? (statusFilter as FlowSummaryParams['status'])
      : undefined,
    stage: stageFilter === '' ? undefined : (stageFilter as FlowStage),
    minSeconds: minSeconds === '' || Number.isNaN(Number(minSeconds)) ? undefined : Number(minSeconds),
  };

  const flow = useAsync(() => getFlowSummary(params), true, [statusFilter, stageFilter, minSeconds]);
  const kitchenLoad = useAsync(() => getKitchenLoad(), true, []);

  const refresh = () => {
    flow.refetch();
    kitchenLoad.refetch();
  };
  usePolling(refresh, POLL_MS);
  useRealtimeChannel('orders', flow.refetch);
  useRealtimeChannel('kitchen', flow.refetch);

  // §18 — reconcile when the connection recovers: fetch authoritative state.
  const previousState = useRef(connectionState);
  useEffect(() => {
    if (previousState.current !== 'CONNECTED' && connectionState === 'CONNECTED') {
      flow.refetch();
    }
    previousState.current = connectionState;
  }, [connectionState, flow]);

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Order flow intelligence"
        subtitle="Where orders spend their time — stage durations come from recorded lifecycle events, never estimates."
        actions={
          <div className="ofl-header-actions">
            <ConnectionBadge state={connectionState} />
            <Button variant="secondary" onClick={refresh}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
          </div>
        }
      />

      <div className="ofl-filters" role="group" aria-label="Order flow filters">
        <label className="ofl-filters__item">
          <span>Status</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="">All active</option>
            {STATUS_FILTERS.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>
        <label className="ofl-filters__item">
          <span>Bottleneck stage</span>
          <select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}>
            <option value="">All stages</option>
            {STAGE_FILTERS.map((stage) => (
              <option key={stage} value={stage}>
                {FLOW_STAGE_LABELS_SHORT[stage]}
              </option>
            ))}
          </select>
        </label>
        <label className="ofl-filters__item">
          <span>Min elapsed (s)</span>
          <input
            type="number"
            min={0}
            max={86400}
            value={minSeconds}
            onChange={(event) => setMinSeconds(event.target.value)}
            placeholder="—"
          />
        </label>
      </div>

      {flow.loading && !flow.data ? (
        <LoadingBlock label="Loading order flows…" />
      ) : flow.error && !flow.data ? (
        <ErrorState error={flow.error} onRetry={flow.refetch} />
      ) : (
        flow.data && <FlowBoard summary={flow.data} kitchenLoad={kitchenLoad.data ?? null} />
      )}
    </div>
  );
}

function ConnectionBadge({ state }: { state: RealtimeConnectionState }) {
  if (state === 'CONNECTED') {
    return (
      <Badge tone="green" pulse ariaLabel="Realtime connection live">
        LIVE
      </Badge>
    );
  }
  const label =
    state === 'RECONNECTING' || state === 'CONNECTING'
      ? 'RECONNECTING'
      : state === 'FAILED'
        ? 'OFFLINE'
        : 'DISCONNECTED';
  return (
    <Badge tone="orange" ariaLabel="Realtime connection down — data may be outdated">
      {label} · DATA MAY BE OUTDATED
    </Badge>
  );
}

function FlowBoard({
  summary,
  kitchenLoad,
}: {
  summary: NonNullable<Awaited<ReturnType<typeof getFlowSummary>>>;
  kitchenLoad: Awaited<ReturnType<typeof getKitchenLoad>> | null;
}) {
  const tickerNow = useTicker(1000);
  const fetchedAtMs = Date.parse(summary.generatedAt);
  const sinceFetchSec = Number.isNaN(fetchedAtMs) ? 0 : Math.max(0, (tickerNow - fetchedAtMs) / 1000);

  const dominantStage = (Object.entries(summary.counts.byStage) as [FlowStage, number][])
    .sort((a, b) => b[1] - a[1])
    .find(([, count]) => count > 0)?.[0];

  return (
    <>
      <div className="stat-grid">
        <StatCard label="Active orders" value={String(summary.counts.active)} meta="Non-terminal, live board" />
        <StatCard
          label="Delayed orders"
          value={String(summary.counts.delayed)}
          meta="Current stage above the delayed threshold"
          accent="red"
        />
        <StatCard label="Elevated orders" value={String(summary.counts.elevated)} meta="Above the elevated threshold" accent="orange" />
        <StatCard
          label="Kitchen bottlenecks"
          value={String(summary.counts.byStage.queue + summary.counts.byStage.preparation)}
          meta="Primary bottleneck in kitchen stages"
        />
      </div>

      <div className="grid-2">
        <Panel
          title="Active orders"
          subtitle="Current stage, live elapsed and flow health"
        >
          {summary.activeOrders.length === 0 ? (
            <StateBlock
              icon={<IconInbox width={26} height={26} />}
              title="No active orders match"
              description="Orders appear here the moment they are placed and flow through the kitchen stages."
            />
          ) : (
            <ul className="ofl-list">
              {summary.activeOrders.map((flow) => {
                const current = flow.stages.find((stage) => stage.isCurrent);
                const seconds = current
                  ? current.runningSeconds === null
                    ? null
                    : current.runningSeconds + sinceFetchSec
                  : null;
                const status = current?.status ?? 'NOT_AVAILABLE';
                return (
                  <li key={flow.orderId}>
                    <Link className="ofl-row" to={`/orders/${flow.orderId}`}>
                      <span className="ofl-row__id">
                        <strong>{flow.orderId}</strong>
                        <span className="text-meta">Table {flow.tableNumber}</span>
                      </span>
                      <span className="ofl-row__stage">
                        {current ? FLOW_STAGE_LABELS_SHORT[current.stage] : flow.status}
                        <span className="ofl-row__clock" aria-label={`Elapsed in current stage: ${formatFlowClock(seconds)}`}>
                          <IconClock width={13} height={13} />
                          {formatFlowClock(seconds)}
                        </span>
                      </span>
                      <span className="ofl-row__state">
                        <Badge tone={stageStatusTone(status)}>
                          {stageStatusIcon(status)} {stageStatusLabel(status)}
                        </Badge>
                        {flow.primaryBottleneck?.status === 'DELAYED' && (
                          <span className="ofl-row__bottleneck">
                            <IconAlert width={13} height={13} /> Bottleneck: {FLOW_STAGE_LABELS_SHORT[flow.primaryBottleneck.stage]}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <HistoricalPanel summary={summary} />
          <KitchenLoadTieIn
            kitchenLoad={kitchenLoad}
            queueBottlenecks={
              (dominantStage === 'queue' || dominantStage === 'preparation')
              && summary.counts.byStage.queue + summary.counts.byStage.preparation > 0
            }
          />
        </div>
      </div>
    </>
  );
}

function HistoricalPanel({ summary }: { summary: NonNullable<Awaited<ReturnType<typeof getFlowSummary>>> }) {
  const { historical } = summary;
  const stages = Object.values(historical.stages);
  return (
    <Panel title="Historical baseline" subtitle="Percentiles from recorded completed orders — shown only when the data qualifies">
      {stages.length > 0 ? (
        <table className="ofl-table">
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Median</th>
              <th scope="col">P75</th>
              <th scope="col">P90</th>
              <th scope="col">Samples</th>
            </tr>
          </thead>
          <tbody>
            {stages.map((stage) => (
              <tr key={stage.stage}>
                <td>{FLOW_STAGE_LABELS_SHORT[stage.stage]}</td>
                <td>{formatFlowDuration(stage.medianSeconds)}</td>
                <td>{formatFlowDuration(stage.p75Seconds)}</td>
                <td>{formatFlowDuration(stage.p90Seconds)}</td>
                <td className="ofl-table__num">{stage.samples}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <StateBlock
          icon={<IconAlert width={24} height={24} />}
          title="Historical comparison not available yet"
          description="The recorded lifecycle corpus does not meet the documented gate yet — documented thresholds are used instead. No statistics are fabricated."
        />
      )}
      {!historical.available && historical.gate.reasons.length > 0 && (
        <ul className="ofl-gate">
          {historical.gate.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {historical.distribution && (
        <div className="ofl-distribution">
          <h4 className="ofl-distribution__title">Bottleneck distribution</h4>
          <p className="text-meta">
            Share of terminal orders with a determinable dominant stage (denominator:{' '}
            {historical.distribution.reduce((sum, entry) => sum + entry.count, 0)} orders).
          </p>
          <ul className="ofl-distribution__list">
            {historical.distribution.map((entry) => (
              <li key={entry.stage}>
                <span>{FLOW_STAGE_LABELS_SHORT[entry.stage]}</span>
                <span className="ofl-distribution__bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(entry.share * 100)}%` }} />
                </span>
                <span className="ofl-table__num">{Math.round(entry.share * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-meta" style={{ marginTop: 'var(--space-12)' }}>
        Recorded corpus: {historical.quality.ordersWithEvents} orders with events · {historical.quality.ordersTerminal} terminal ·{' '}
        {historical.quality.invalidSequenceOrders} invalid sequences · {historical.quality.duplicateTransitionOrders} with duplicate events.
      </p>
    </Panel>
  );
}

function KitchenLoadTieIn({
  kitchenLoad,
  queueBottlenecks,
}: {
  kitchenLoad: Awaited<ReturnType<typeof getKitchenLoad>> | null;
  queueBottlenecks: boolean;
}) {
  if (!kitchenLoad) {
    return (
      <Panel title="Predicted kitchen load">
        <p className="text-meta">Kitchen load prediction unavailable — current kitchen status remains available on the kitchen board.</p>
      </Panel>
    );
  }
  const predicted = kitchenLoad.prediction[kitchenLoad.prediction.length - 1];
  const predictedPercent = predicted?.predictedLoadPercent ?? kitchenLoad.current.loadPercent;
  return (
    <Panel title="Predicted kitchen load" subtitle="Novelty 2 signal — measured independently of the flow analysis">
      <div className="ofl-tiein">
        <span className="ofl-tiein__value">
          {predictedPercent}
          <span className="ofl-tiein__unit">%</span>
        </span>
        <Badge tone={pressureTone(kitchenLoad.current.pressure)}>{kitchenLoad.current.pressure}</Badge>
      </div>
      <p className="text-meta" style={{ marginTop: 'var(--space-8)' }}>
        {queueBottlenecks
          ? `Current kitchen-stage delays are occurring during a ${kitchenLoad.current.pressure.toLowerCase()}-pressure predicted-load period (${predictedPercent}% at +${predicted?.horizonMinutes ?? 30} min). These are two independent measurements — the prediction is not the cause of the delay.`
          : `Predicted load at +${predicted?.horizonMinutes ?? 30} min is ${predictedPercent}% (model ${kitchenLoad.model.version}).`}
      </p>
    </Panel>
  );
}
