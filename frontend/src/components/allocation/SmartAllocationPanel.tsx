import { useEffect, useState } from 'react';
import { errorMessage } from '../../api/client';
import {
  getSingleTableAllocation,
  getTableAllocation,
  type AllocationAvailability,
  type AllocationCandidate,
  type AllocationResponse,
} from '../../api/tableAllocation';
import { useRealtimeChannel } from '../../realtime/realtime-provider';

/**
 * SMART TABLE ALLOCATION panel (Novelty 4) — advisory, explainable, and
 * deliberately NOT an assignment UI.
 *
 * Backend authority: this panel never calls a write endpoint. Staff confirm by
 * using the existing flows (create order for the table, or set its status), and
 * the backend re-validates at that moment — the recommendation can be stale by
 * then, which is exactly why the panel shows its own age.
 *
 * Realtime: subscribes to the existing `tables` / `orders` invalidation
 * channels so a candidate list cannot silently rot while it is on screen.
 *
 * Accessibility: availability is communicated by icon + label + colour (never
 * colour alone), every candidate is a real <button>, and the panel is a
 * labelled <section>.
 */

const AVAILABILITY_LABEL: Record<AllocationAvailability, string> = {
  AVAILABLE_NOW: 'Available now',
  OCCUPIED: 'Occupied',
  RESERVED: 'Held',
  UNAVAILABLE: 'Not suitable',
};

const AVAILABILITY_ICON: Record<AllocationAvailability, string> = {
  AVAILABLE_NOW: '●', // filled circle
  OCCUPIED: '■', // filled square
  RESERVED: '◆', // diamond
  UNAVAILABLE: '✕', // cross
};

/** Recommendations older than this are flagged before staff act on them. */
const STALE_AFTER_MS = 30_000;

function ageLabel(generatedAt: string, nowMs: number): string {
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(generatedAt)) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)}m ago`;
}

interface SmartAllocationPanelProps {
  /** Pre-selected table (from the Digital Twin floor map). */
  focusedTableNumber?: number | null;
  onUseTable?: (tableNumber: number) => void;
}

export function SmartAllocationPanel({ focusedTableNumber, onUseTable }: SmartAllocationPanelProps) {
  const [partySize, setPartySize] = useState('2');
  const [allocation, setAllocation] = useState<AllocationResponse | null>(null);
  const [focus, setFocus] = useState<AllocationCandidate | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<number>(Date.now());
  const [tick, setTick] = useState(0);

  const parsedParty = Number(partySize);
  const partyValid = Number.isInteger(parsedParty) && parsedParty >= 1 && parsedParty <= 50;

  const load = () => {
    if (!partyValid) {
      setAllocation(null);
      setError('Enter a party size between 1 and 50.');
      return;
    }
    setLoading(true);
    setError(null);
    getTableAllocation(parsedParty)
      .then((response) => {
        setAllocation(response);
        setCheckedAt(Date.now());
      })
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  };

  // Re-check when the party size changes to a valid value, and whenever a table
  // or order changes elsewhere (realtime invalidation).
  useEffect(() => {
    if (partyValid) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedParty]);

  useRealtimeChannel('tables', () => {
    if (partyValid) load();
  });
  useRealtimeChannel('orders', () => {
    if (partyValid) load();
  });

  // Keep the "checked Ns ago" label honest without re-fetching.
  useEffect(() => {
    const id = window.setInterval(() => setTick((value) => value + 1), 5000);
    return () => window.clearInterval(id);
  }, []);

  // When a table is selected on the floor map, fetch its own suitability card.
  useEffect(() => {
    if (focusedTableNumber == null || !partyValid) {
      setFocus(null);
      return;
    }
    let cancelled = false;
    getSingleTableAllocation(focusedTableNumber, parsedParty)
      .then((candidate) => {
        if (!cancelled) setFocus(candidate);
      })
      .catch(() => {
        if (!cancelled) setFocus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [focusedTableNumber, parsedParty, partyValid, allocation]);

  const stale = allocation !== null && Date.now() - checkedAt > STALE_AFTER_MS;
  void tick; // re-render trigger for the age label

  return (
    <section className="alloc-panel" aria-label="Smart table allocation">
      <header className="alloc-panel__head">
        <div>
          <h2 className="alloc-panel__title">Smart table allocation</h2>
          <p className="alloc-panel__sub">Decision support — the backend confirms the assignment.</p>
        </div>
      </header>

      <div className="alloc-controls">
        <label className="alloc-field" htmlFor="alloc-party">
          <span className="alloc-field__label">Party size</span>
          <input
            id="alloc-party"
            className="alloc-input"
            type="number"
            min={1}
            max={50}
            inputMode="numeric"
            value={partySize}
            onChange={(event) => setPartySize(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') load();
            }}
          />
        </label>
        <button type="button" className="alloc-btn" onClick={load} disabled={loading}>
          {loading ? 'Checking…' : 'Find tables'}
        </button>
      </div>

      {focus && <TableSuitabilityCard candidate={focus} onUseTable={onUseTable} />}

      {error && (
        <p className="alloc-error" role="alert">
          {error}
        </p>
      )}

      {stale && (
        <p className="alloc-stale" role="status">
          Recommendations may be outdated — refresh before assigning.
        </p>
      )}

      {allocation && (
        <>
          <p className="alloc-meta">
            {allocation.summary.validCandidates} suitable table
            {allocation.summary.validCandidates === 1 ? '' : 's'} of {allocation.summary.totalTables}
            {' · '}
            checked {ageLabel(allocation.generatedAt, Date.now())}
          </p>

          {allocation.recommendations.length === 0 ? (
            <p className="alloc-empty">
              No table can seat a party of {allocation.query.partySize} right now.
            </p>
          ) : (
            <ul className="alloc-list">
              {allocation.recommendations.map((candidate) => (
                <li key={candidate.tableNumber}>
                  <CandidateRow candidate={candidate} onUseTable={onUseTable} />
                </li>
              ))}
            </ul>
          )}

          {allocation.rejected.length > 0 && (
            <details className="alloc-rejected">
              <summary>
                Why {allocation.rejected.length} table
                {allocation.rejected.length === 1 ? ' is' : 's are'} not listed
              </summary>
              <ul className="alloc-list alloc-list--muted">
                {allocation.rejected.map((candidate) => (
                  <li key={candidate.tableNumber}>
                    <CandidateRow candidate={candidate} />
                  </li>
                ))}
              </ul>
            </details>
          )}

          <MethodDisclosure allocation={allocation} />
        </>
      )}
    </section>
  );
}

function CandidateRow({
  candidate,
  onUseTable,
}: {
  candidate: AllocationCandidate;
  onUseTable?: (tableNumber: number) => void;
}) {
  return (
    <div className={`alloc-row alloc-row--${candidate.availability.toLowerCase()}`}>
      <span className="alloc-row__status" aria-hidden="true">
        {AVAILABILITY_ICON[candidate.availability]}
      </span>
      <div className="alloc-row__main">
        <span className="alloc-row__title">
          Table {String(candidate.tableNumber).padStart(2, '0')}
          <span className="alloc-row__cap">capacity {candidate.capacity}</span>
        </span>
        <span className="alloc-row__state">
          {AVAILABILITY_LABEL[candidate.availability]}
          {candidate.currentOrder ? ` · order ${candidate.currentOrder.orderId} (${candidate.currentOrder.status})` : ''}
        </span>
        {candidate.reasons.length > 0 && (
          <ul className="alloc-reasons">
            {candidate.reasons.map((reason) => (
              <li key={reason.code}>
                <span aria-hidden="true">✓</span> {reason.text}
              </li>
            ))}
          </ul>
        )}
        {!candidate.valid && (
          <ul className="alloc-constraints">
            {candidate.constraints
              .filter((constraint) => !constraint.passed)
              .map((constraint) => (
                <li key={constraint.code}>
                  <span aria-hidden="true">✕</span> {constraint.label}: {constraint.detail}
                </li>
              ))}
          </ul>
        )}
      </div>
      {candidate.valid && onUseTable && (
        <button
          type="button"
          className="alloc-btn alloc-btn--sm"
          onClick={() => onUseTable(candidate.tableNumber)}
        >
          Use table {candidate.tableNumber}
        </button>
      )}
    </div>
  );
}

function TableSuitabilityCard({
  candidate,
  onUseTable,
}: {
  candidate: AllocationCandidate;
  onUseTable?: (tableNumber: number) => void;
}) {
  return (
    <div className={`alloc-focus alloc-focus--${candidate.availability.toLowerCase()}`}>
      <h3 className="alloc-focus__title">
        Table {candidate.tableNumber} · {AVAILABILITY_LABEL[candidate.availability]}
      </h3>
      <ul className="alloc-reasons">
        {candidate.reasons.map((reason) => (
          <li key={reason.code}>
            <span aria-hidden="true">✓</span> {reason.text}
          </li>
        ))}
        {!candidate.valid &&
          candidate.constraints
            .filter((constraint) => !constraint.passed)
            .map((constraint) => (
              <li key={constraint.code} className="alloc-reasons__bad">
                <span aria-hidden="true">✕</span> {constraint.label}: {constraint.detail}
              </li>
            ))}
      </ul>
      {candidate.valid && onUseTable && (
        <button
          type="button"
          className="alloc-btn alloc-btn--sm"
          onClick={() => onUseTable(candidate.tableNumber)}
        >
          Use table {candidate.tableNumber}
        </button>
      )}
    </div>
  );
}

function MethodDisclosure({ allocation }: { allocation: AllocationResponse }) {
  return (
    <details className="alloc-method">
      <summary>How this was decided</summary>
      <dl className="alloc-method__list">
        <dt>Hard constraints</dt>
        <dd>{allocation.method.hardConstraints.join(' · ')}</dd>
        <dt>Soft preferences</dt>
        <dd>{allocation.method.softPreferences.join(' · ')}</dd>
        <dt>Ranking</dt>
        <dd>{allocation.method.ranking}</dd>
        <dt>Score</dt>
        <dd>{allocation.method.score === null ? 'none — no opaque score is produced' : allocation.method.score}</dd>
        <dt>Reservation conflicts</dt>
        <dd>{allocation.method.reservationConflictDetection}</dd>
      </dl>
      <ul className="alloc-method__notes">
        {allocation.method.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </details>
  );
}