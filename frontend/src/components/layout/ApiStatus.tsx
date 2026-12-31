import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getHealth } from '../../api/health';
import { useStatus } from '../../context/StatusContext';
import { useToast } from '../../context/ToastContext';
import { usePolling } from '../../hooks/usePolling';
import { connectivity, type ConnectivitySnapshot } from '../../offline/connectivity';
import { requestSync } from '../../offline/sync-engine';

type ApiState = 'checking' | 'online' | 'offline';

/**
 * LIVE CONNECTIVITY BADGE (Novelty 8 extension of the Phase-15 indicator).
 *
 * Polls the PUBLIC /health endpoint every 30s as before, and now layers the
 * offline-first state machine on top: browser link state, the mutation queue
 * depth, sync in flight / failed, and conflicts the server refused. One badge,
 * one truth — transport state comes from the connectivity store, API freshness
 * from the health poll, and the label is the more urgent of the two.
 */
export function ApiStatus() {
  const [state, setState] = useState<ApiState>('checking');
  const { reportSuccessfulPoll, reportPollingFailure } = useStatus();
  const toast = useToast();
  const snapshot: ConnectivitySnapshot = useSyncExternalStore(
    connectivity.subscribe,
    connectivity.getSnapshot,
    connectivity.getSnapshot,
  );

  const check = useCallback(async () => {
    try {
      await getHealth();
      setState('online');
      reportSuccessfulPoll('health');
    } catch {
      setState('offline');
      reportPollingFailure('health');
    }
  }, [reportSuccessfulPoll, reportPollingFailure]);

  /* oxlint-disable react/set-state-in-effect -- initial network probe, result lands asynchronously */
  useEffect(() => {
    void check();
  }, [check]);
  /* oxlint-enable react/set-state-in-effect */

  usePolling(() => void check(), 30000);

  // Conflict/drop notices arrive from the sync engine (a non-React module);
  // this component is their translation into operator-facing messages.
  const seen = useRef({ conflicts: 0, dropped: 0 });
  useEffect(() => {
    if (snapshot.conflicts.length > seen.current.conflicts) {
      const latest = snapshot.conflicts[snapshot.conflicts.length - 1];
      toast.info(`Queued ${latest.operation} not applied — the server already had newer state. ${latest.message}`);
    }
    if (snapshot.dropped.length > seen.current.dropped) {
      const latest = snapshot.dropped[snapshot.dropped.length - 1];
      toast.error(`Queued ${latest.operation} rejected by the server and removed: ${latest.message}`);
    }
    seen.current = { conflicts: snapshot.conflicts.length, dropped: snapshot.dropped.length };
  }, [snapshot.conflicts, snapshot.dropped, toast]);

  const offline = state === 'offline' || snapshot.mode === 'OFFLINE';
  const showSyncNow = snapshot.queueDepth > 0 && !offline;

  let label = 'Live';
  if (snapshot.mode === 'SYNCING') label = 'Syncing…';
  else if (snapshot.mode === 'SYNC_ERROR') label = 'Sync failed';
  else if (offline) label = snapshot.queueDepth > 0 ? `Offline · ${snapshot.queueDepth} queued` : 'Offline';
  else if (snapshot.queueDepth > 0) label = `${snapshot.queueDepth} queued`;
  else if (state === 'checking') label = 'Connecting';

  const title = offline
    ? 'No connection — changes are queued and cached data is shown. Click to retry the connection.'
    : snapshot.mode === 'SYNC_ERROR'
      ? `Last sync failed: ${snapshot.lastSyncError ?? 'unknown error'} — automatic retry scheduled.`
      : snapshot.queueDepth > 0
        ? `${snapshot.queueDepth} change(s) waiting to sync. Click to re-check the connection.`
        : 'API connection status — click to re-check';

  return (
    <div className="api-status-group">
      <button
        type="button"
        className={`api-status ${offline || snapshot.mode === 'SYNC_ERROR' ? 'api-status--offline' : ''}`}
        onClick={() => void check()}
        title={title}
      >
        <span className="api-status__dot" aria-hidden="true" />
        <span>{label}</span>
      </button>
      {showSyncNow && (
        <button type="button" className="api-status api-status--sync" onClick={() => requestSync()} title="Send the queued changes now">
          <span>Sync now</span>
        </button>
      )}
    </div>
  );
}