import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getCommandCenter } from '../../api/commandCenter';
import type {
  ActiveOrderRow,
  AttentionItem,
  CommandCenterSnapshot,
  DemandSection,
  FloorSection,
  PredictionsSection,
  RecentChange,
  SupplySection,
} from '../../api/command-center-types';
import { PageHeader, Panel } from '../../components/ui/Cards';
import { ErrorState, LoadingBlock } from '../../components/ui/Button';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useTicker } from '../../hooks/useTicker';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { AttentionQueue } from '../../components/command-center/AttentionQueue';
import { CopilotPanel } from '../../components/copilot/CopilotPanel';
import { PressurePanel } from '../../components/pressure/PressurePanel';
import { FreshnessNote, SectionState } from '../../components/command-center/SectionState';
import {
  freshnessIcon,
  freshnessLabel,
  freshnessTone,
  operationalIcon,
  operationalLabel,
  operationalTone,
  relativeAge,
  sectionStatusIcon,
  sectionStatusLabel,
  sectionStatusTone,
  StateChip,
} from '../../components/command-center/stateVocabulary';

/**
 * RESTAURANT COMMAND CENTER (Novelty 10).
 *
 * The page is a renderer, not a calculator. Every number it shows comes from
 * the snapshot envelope produced by the backend, and every card degrades on its
 * own so one failing subsystem cannot blank the operational view.
 *
 * Refresh strategy mirrors the existing app: realtime invalidation with a
 * polling floor. The poll interval is deliberately not tighter than the
 * backend's own 10s cache TTL, so the client cannot outrun its own freshness
 * guarantee.
 */

const POLL_MS = 15000;

export default function CommandCenterPage() {
  const navigate = useNavigate();

  const load = useCallback(() => getCommandCenter(), []);
  const snapshotState = useAsync(load);

  // One clock for the whole page. Relative-age labels advance from this rather
  // than from Date.now() inside each card, so every timestamp on screen is
  // measured against the same instant.
  const nowMs = useTicker(1000, snapshotState.data !== null);

  // Realtime invalidation: any operational event refreshes the bounded
  // snapshot. Debouncing is handled upstream by the realtime provider.
  useRealtimeChannel('command-center', () => {
    void snapshotState.refetch();
  });

  // Polling floor guarantees the view still advances if realtime is degraded.
  usePolling(() => void snapshotState.refetch(), POLL_MS, snapshotState.data !== null);

  const drillDown = useCallback((href: string) => navigate(href), [navigate]);

  if (snapshotState.loading && snapshotState.data === null) {
    return (
      <>
        <PageHeader title="Command Center" subtitle="Unified operational view" />
        <LoadingBlock label="Loading the operational snapshot" />
      </>
    );
  }

  if (snapshotState.error && snapshotState.data === null) {
    return (
      <>
        <PageHeader title="Command Center" subtitle="Unified operational view" />
        <ErrorState error={snapshotState.error} onRetry={() => void snapshotState.refetch()} />
      </>
    );
  }

  const snapshot = snapshotState.data;
  if (snapshot === null) return null;

  return (
    <div className="command-center">
      <PageHeader
        title="Command Center"
        subtitle={snapshot.identity.scopeNote}
        eyebrow="Operational overview"
        actions={
          <div className="command-center__header-actions">
            <StateChip
              Icon={operationalIcon(snapshot.operationalState)}
              tone={operationalTone(snapshot.operationalState)}
              srPrefix="Operational state"
            >
              {operationalLabel(snapshot.operationalState)}
            </StateChip>
            <StateChip
              Icon={freshnessIcon(snapshot.freshness.freshness)}
              tone={freshnessTone(snapshot.freshness.freshness)}
              srPrefix="Data freshness"
            >
              {freshnessLabel(snapshot.freshness.freshness)}
            </StateChip>
            <span className="command-center__updated">
              Updated{' '}
              {relativeAge(Math.max(0, Math.round((nowMs - Date.parse(snapshot.generatedAt)) / 1000)))}
            </span>
          </div>
        }
      />

      {snapshot.operationalState !== 'LIVE' && (
        <div className="command-center__banner" role="status">
          <StateChip
            Icon={operationalIcon(snapshot.operationalState)}
            tone={operationalTone(snapshot.operationalState)}
            srPrefix="Operational state"
          >
            {operationalLabel(snapshot.operationalState)}
          </StateChip>
          <p>
            {snapshot.operationalState === 'OFFLINE'
              ? 'No live connection to the backend. Values below are the last snapshot received and must not be treated as current.'
              : snapshot.degradedSections.length > 0
                ? `${snapshot.degradedSections.length} section(s) could not be refreshed: ${snapshot.degradedSections
                    .map((section) => section.section)
                    .join(', ')}. The remaining sections are live.`
                : 'Some sections are showing cached values while the connection recovers.'}
          </p>
        </div>
      )}

      <div className="command-center__grid">
        <Panel
          title="Operations copilot"
          subtitle="Ask a question — answers cite the same live services this view renders, and never change anything"
          className="command-center__panel command-center__panel--copilot"
        >
          <CopilotPanel />
        </Panel>

        <Panel
          title="Operational pressure"
          subtitle="Derived from measured workload against documented capacity"
          className="command-center__panel command-center__panel--pressure"
        >
          <SectionState
            label="Pressure"
            envelope={snapshot.sections.pressure}
            loading={<LoadingBlock label="Computing pressure" />}
          >
            {() => (
              <PressurePanel
                pressure={snapshot.sections.pressure.data}
                unavailable={
                  snapshot.sections.pressure.status === 'UNAVAILABLE'
                    ? { reason: snapshot.sections.pressure.reason }
                    : null
                }
                onDrillDown={drillDown}
              />
            )}
          </SectionState>
        </Panel>

        <Panel
          title="Attention"
          subtitle="Situations currently observed, grouped"
          className="command-center__panel command-center__panel--attention"
          actions={
            <StateChip
              Icon={sectionStatusIcon(snapshot.sections.attention.status)}
              tone={sectionStatusTone(snapshot.sections.attention.status)}
              srPrefix="Section status"
            >
              {sectionStatusLabel(snapshot.sections.attention.status)}
            </StateChip>
          }
        >
          <SectionState
            label="Attention"
            envelope={snapshot.sections.attention}
            loading={<LoadingBlock label="Deriving attention queue" />}
          >
            {(data) => <AttentionQueue items={data as AttentionItem[]} onDrillDown={drillDown} nowMs={nowMs} />}
          </SectionState>
        </Panel>

        <FloorCard envelope={snapshot.sections.floor} onDrillDown={drillDown} />
        <KitchenCard snapshot={snapshot} onDrillDown={drillDown} />

        <Panel
          title="Active orders"
          subtitle="Bounded overview — the full list lives in Orders"
          className="command-center__panel"
        >
          <SectionState
            label="Orders"
            envelope={snapshot.sections.orders}
            loading={<LoadingBlock label="Loading active orders" />}
          >
            {(data) => <OrdersCard orders={data as ActiveOrderRow[]} onDrillDown={drillDown} />}
          </SectionState>
        </Panel>

        <Panel
          title="Demand"
          subtitle="Dish demand — not ingredient consumption"
          className="command-center__panel"
        >
          <SectionState
            label="Demand"
            envelope={snapshot.sections.demand}
            loading={<LoadingBlock label="Loading demand" />}
          >
            {(data) => <DemandCard demand={data as DemandSection} onDrillDown={drillDown} />}
          </SectionState>
        </Panel>

        <Panel
          title="Inventory & waste"
          subtitle="Capability declarations"
          className="command-center__panel"
        >
          <SectionState
            label="Supply"
            envelope={snapshot.sections.supply}
            loading={<LoadingBlock label="Loading supply capabilities" />}
          >
            {(data) => <SupplyCard supply={data as SupplySection} />}
          </SectionState>
        </Panel>

        <Panel
          title="Predictions"
          subtitle="Forward-looking model output — never an observation"
          className="command-center__panel"
        >
          <SectionState
            label="Predictions"
            envelope={snapshot.sections.predictions}
            loading={<LoadingBlock label="Loading predictions" />}
          >
            {(data) => <PredictionsCard predictions={data as PredictionsSection} />}
          </SectionState>
        </Panel>

        <Panel
          title="Recent changes"
          subtitle="Grouped domain events"
          className="command-center__panel"
        >
          <SectionState
            label="Recent changes"
            envelope={snapshot.sections.recentChanges}
            loading={<LoadingBlock label="Loading recent changes" />}
          >
            {(data) => <ChangesCard changes={data as RecentChange[]} />}
          </SectionState>
        </Panel>
      </div>

      <section className="command-center__limitations">
        <h3>How to read this view</h3>
        <ul>
          {snapshot.limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// --- section cards -----------------------------------------------------------

function FloorCard({
  envelope,
  onDrillDown,
}: {
  envelope: CommandCenterSnapshot['sections']['floor'];
  onDrillDown: (href: string) => void;
}) {
  return (
    <Panel
      title="Floor"
      subtitle="Occupancy and seating capacity"
      className="command-center__panel"
      actions={
        <button type="button" className="cc-linkbutton" onClick={() => onDrillDown('/tables')}>
          Open table map →
        </button>
      }
    >
      <SectionState label="Floor" envelope={envelope} loading={<LoadingBlock />}>
        {(data) => {
          const floor = data as FloorSection;
          return (
            <div className="cc-floor">
              <dl className="cc-stats">
                <div>
                  <dt>Occupied</dt>
                  <dd>
                    {floor.occupiedTables} / {floor.totalTables}
                  </dd>
                </div>
                <div>
                  <dt>Available</dt>
                  <dd>{floor.availableTables}</dd>
                </div>
                <div>
                  <dt>Held (RESERVED)</dt>
                  <dd>{floor.heldTables}</dd>
                </div>
                <div>
                  <dt>Seats available</dt>
                  <dd>
                    {floor.availableSeats} / {floor.totalSeats}
                  </dd>
                </div>
              </dl>
              <ul className="cc-floor__grid">
                {floor.tables.map((table) => (
                  <li
                    key={table.tableNumber}
                    className="cc-floor__tile"
                    data-status={table.status}
                    data-occupied={table.activeOrders > 0}
                    title={
                      table.overriddenByOrder
                        ? `Table ${table.tableNumber} is ${table.status} in the status column but has an active order, which is the stronger evidence`
                        : undefined
                    }
                  >
                    <span className="cc-floor__number">{table.tableNumber}</span>
                    <span className="cc-floor__capacity">{table.capacity}p</span>
                    {table.overriddenByOrder && (
                      <span className="cc-floor__override">active order</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        }}
      </SectionState>
    </Panel>
  );
}

function KitchenCard({
  snapshot,
  onDrillDown,
}: {
  snapshot: CommandCenterSnapshot;
  onDrillDown: (href: string) => void;
}) {
  const envelope = snapshot.sections.kitchen;
  return (
    <Panel
      title="Kitchen"
      subtitle="Current workload and its baseline"
      className="command-center__panel"
      actions={
        <button type="button" className="cc-linkbutton" onClick={() => onDrillDown('/kitchen')}>
          Open kitchen board →
        </button>
      }
    >
      <SectionState label="Kitchen" envelope={envelope} loading={<LoadingBlock />}>
        {(data) => {
          const component = data as NonNullable<typeof envelope.data>;
          return (
            <div className="cc-kitchen">
              <div className="cc-kitchen__state" data-state={component.state}>
                <span className="cc-kitchen__observed">
                  <strong>{component.observedValue}</strong> {component.observedUnit}
                </span>
                <span className="cc-kitchen__comparison">{component.comparison}</span>
              </div>
              <FreshnessNote freshness={component.freshness} detail={`model ${component.modelStatus}`} />
              <ul className="cc-evidence__lines">
                {component.evidence.map((line) => (
                  <li key={`${line.label}-${line.observed}`}>
                    <span className="cc-evidence__label">{line.label}</span>
                    <span className="cc-evidence__observed">{line.observed}</span>
                    <span className="cc-evidence__comparison">{line.comparison}</span>
                  </li>
                ))}
              </ul>
              <p className="cc-kitchen__basis">{component.baseline.basis}</p>
            </div>
          );
        }}
      </SectionState>
    </Panel>
  );
}

function OrdersCard({
  orders,
  onDrillDown,
}: {
  orders: ActiveOrderRow[];
  onDrillDown: (href: string) => void;
}) {
  if (orders.length === 0) {
    return (
      <p className="cc-card__empty">
        No orders are currently in flight. This is an observation of zero active orders, not a loading placeholder.
      </p>
    );
  }

  return (
    <>
      <table className="cc-table">
        <caption className="sr-only">Active orders overview</caption>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Table</th>
            <th scope="col">Status</th>
            <th scope="col">Items</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.orderId}>
              <th scope="row">
                <button
                  type="button"
                  className="cc-linkbutton"
                  onClick={() => onDrillDown(`/orders/${order.orderId}`)}
                >
                  {order.orderId}
                </button>
              </th>
              <td>{order.tableNumber}</td>
              <td>{order.status}</td>
              <td>{order.items}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="cc-card__footnote">
        Showing the first {orders.length} active orders. The complete list, with items and billing, is in Orders.
      </p>
    </>
  );
}

function DemandCard({
  demand,
  onDrillDown,
}: {
  demand: DemandSection;
  onDrillDown: (href: string) => void;
}) {
  return (
    <div className="cc-demand">
      <dl className="cc-stats">
        <div>
          <dt>Net units</dt>
          <dd>{demand.totals.netUnits}</dd>
        </div>
        <div>
          <dt>In flight</dt>
          <dd>{demand.totals.inFlightUnits}</dd>
        </div>
        <div>
          <dt>Cancelled</dt>
          <dd>{demand.totals.cancelledUnits}</dd>
        </div>
        <div>
          <dt>Menu items</dt>
          <dd>{demand.totals.menuItems}</dd>
        </div>
      </dl>

      {demand.topItems.length > 0 && (
        <ul className="cc-bars">
          {demand.topItems.map((item) => {
            const max = demand.topItems[0]?.netUnits ?? 1;
            return (
              <li key={item.foodId} className="cc-bars__row">
                <span className="cc-bars__label">{item.name}</span>
                <span className="cc-bars__track" aria-hidden="true">
                  <span
                    className="cc-bars__fill"
                    style={{ width: `${max > 0 ? Math.round((100 * item.netUnits) / max) : 0}%` }}
                  />
                </span>
                <span className="cc-bars__value">{item.netUnits}</span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="cc-demand__readiness">
        <StateChip
          tone={demand.readiness.status === 'AVAILABLE' ? 'green' : 'slate'}
          srPrefix="Time-based demand readiness"
        >
          {demand.readiness.status === 'AVAILABLE'
            ? 'Time-based patterns available'
            : 'Time-based patterns withheld'}
        </StateChip>
        <p>
          {demand.readiness.evidence.distinctDays} distinct day(s) and {demand.readiness.evidence.events} recorded
          order event(s) across {demand.readiness.evidence.spanDays.toFixed(3)} days.
        </p>
        <ul className="cc-demand__capabilities">
          {demand.readiness.timeBasedCapabilities.map((capability) => (
            <li key={capability.capability}>
              {capability.capability}: {capability.status.replace(/_/g, ' ').toLowerCase()}
            </li>
          ))}
        </ul>
      </div>

      <button type="button" className="cc-linkbutton" onClick={() => onDrillDown('/menu')}>
        Open menu intelligence →
      </button>
    </div>
  );
}

/** Exported for component tests; mounted on the Command Center as a card. */
export function SupplyCard({ supply }: { supply: SupplySection }) {
  return (
    <div className="cc-supply">
      <StateChip tone="slate" srPrefix="Support status">
        {supply.status.replace(/_/g, ' ').toLowerCase()}
      </StateChip>
      <p className="cc-supply__note">{supply.note}</p>

      {supply.supportedCapabilities.length > 0 && (
        <div className="cc-supply__group">
          <h5>Supported</h5>
          <ul>
            {supply.supportedCapabilities.map((capability) => (
              <li key={capability.capability}>
                <strong>{capability.capability}</strong> — {capability.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="cc-supply__group">
        <summary>{supply.unsupportedCapabilities.length} capability declarations withheld</summary>
        <ul>
          {supply.unsupportedCapabilities.map((capability) => (
            <li key={capability.capability}>
              <strong>{capability.capability}</strong> — {capability.reason}
              {capability.missingEntities.length > 0 && (
                <span className="cc-supply__missing">
                  {' '}
                  (missing: {capability.missingEntities.join(', ')})
                </span>
              )}
            </li>
          ))}
        </ul>
      </details>

      {supply.integrityFindings.length > 0 && (
        <details className="cc-supply__group">
          <summary>{supply.integrityFindings.length} data-integrity finding(s)</summary>
          <ul>
            {supply.integrityFindings.map((finding) => (
              <li key={finding.finding}>
                <strong>{finding.finding}</strong> ({finding.severity}, {finding.count}) — {finding.detail}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PredictionsCard({ predictions }: { predictions: PredictionsSection }) {
  return (
    <div className="cc-predictions">
      <StateChip tone="orange" srPrefix="Section content">
        {predictions.label}
      </StateChip>
      <p className="cc-predictions__intro">
        Everything below is model output. It is kept separate from the observed sections above and is never combined
        with them.
      </p>

      {predictions.kitchenLoad ? (
        <div className="cc-predictions__group">
          <h5>Kitchen load</h5>
          <p className="cc-predictions__model">
            model {predictions.kitchenLoad.modelVersion} · ML {predictions.kitchenLoad.mlStatus} · uncertainty{' '}
            {predictions.kitchenLoad.uncertainty.level}
          </p>
          <table className="cc-table">
            <caption className="sr-only">Predicted kitchen workload by horizon</caption>
            <thead>
              <tr>
                <th scope="col">Horizon</th>
                <th scope="col">Predicted items</th>
                <th scope="col">Predicted load</th>
              </tr>
            </thead>
            <tbody>
              {predictions.kitchenLoad.horizons.map((horizon) => (
                <tr key={horizon.horizonMinutes}>
                  <th scope="row">+{horizon.horizonMinutes} min</th>
                  <td>{horizon.predictedWorkloadItems}</td>
                  <td>{horizon.predictedLoadPercent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cc-predictions__method">{predictions.kitchenLoad.uncertainty.method}</p>
        </div>
      ) : (
        <p className="cc-card__empty">Kitchen prediction is unavailable in this snapshot.</p>
      )}

      <div className="cc-predictions__group">
        <h5>Pressure forecast</h5>
        <p>{predictions.pressureForecast.reason}</p>
      </div>

      <div className="cc-predictions__group">
        <h5>Demand forecast</h5>
        <p>{predictions.demandForecast.reason}</p>
      </div>
    </div>
  );
}

function ChangesCard({ changes }: { changes: RecentChange[] }) {
  if (changes.length === 0) {
    return (
      <p className="cc-card__empty">
        No domain events have been recorded yet. This reads the event feed directly; nothing is generated.
      </p>
    );
  }

  return (
    <ul className="cc-changes">
      {changes.map((change) => (
        <li key={change.id} className="cc-changes__item">
          <time dateTime={change.at} className="cc-changes__time">
            {new Date(change.at).toLocaleTimeString()}
          </time>
          <span className="cc-changes__summary">{change.summary}</span>
          {change.entities.length > 0 && (
            <span className="cc-changes__entities">{change.entities.join(', ')}</span>
          )}
        </li>
      ))}
    </ul>
  );
}