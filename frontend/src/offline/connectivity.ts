/**
 * CONNECTIVITY STORE (Novelty 8) — single source of truth for the offline
 * state machine, framework-agnostic so the sync engine, the API client and
 * React can all read it without a cycle.
 *
 * Modes:
 *   ONLINE      — requests go to the server; queue (if any) drains
 *   OFFLINE     — browser offline or the API is unreachable; mutations queue
 *   RECONNECTING— link is back, queue not yet drained
 *   SYNCING     — a flush is in flight right now
 *   SYNC_ERROR  — flush failed on the transport; backoff retry scheduled
 *
 * This store tracks TRANSPORT state only. API data freshness (STALE/LIVE) is a
 * different question and stays in StatusContext — the badge combines both.
 */

export type ConnectionMode = 'ONLINE' | 'OFFLINE' | 'RECONNECTING' | 'SYNCING' | 'SYNC_ERROR';

export interface ConflictNotice {
  key: string;
  operation: string;
  message: string;
  at: string;
}

export interface ConnectivitySnapshot {
  mode: ConnectionMode;
  /** navigator.onLine — the browser's own link state. */
  browserOffline: boolean;
  /** The API refused a health check even though the browser thinks it is online. */
  apiUnreachable: boolean;
  queueDepth: number;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** Server refused stale offline writes (newer state won). Session-scoped. */
  conflicts: ConflictNotice[];
  /** Deterministic rejections dropped from the queue this session. */
  dropped: ConflictNotice[];
  /** Set when a GET was answered from the offline cache instead of the network. */
  lastCacheReadAt: string | null;
}

const initial: ConnectivitySnapshot = {
  mode: typeof navigator !== 'undefined' && navigator.onLine === false ? 'OFFLINE' : 'ONLINE',
  browserOffline: typeof navigator !== 'undefined' && navigator.onLine === false,
  apiUnreachable: false,
  queueDepth: 0,
  lastSyncAt: null,
  lastSyncError: null,
  conflicts: [],
  dropped: [],
  lastCacheReadAt: null,
};

let snapshot: ConnectivitySnapshot = initial;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function patch(next: Partial<ConnectivitySnapshot>): void {
  const merged = { ...snapshot, ...next };
  if (
    merged.mode === snapshot.mode &&
    merged.browserOffline === snapshot.browserOffline &&
    merged.apiUnreachable === snapshot.apiUnreachable &&
    merged.queueDepth === snapshot.queueDepth &&
    merged.lastSyncAt === snapshot.lastSyncAt &&
    merged.lastSyncError === snapshot.lastSyncError &&
    merged.lastCacheReadAt === snapshot.lastCacheReadAt &&
    merged.conflicts === snapshot.conflicts &&
    merged.dropped === snapshot.dropped
  ) {
    return; // no-op patches must not wake React subscribers
  }
  snapshot = merged;
  emit();
}

export const connectivity = {
  getSnapshot(): ConnectivitySnapshot {
    return snapshot;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setMode(mode: ConnectionMode): void {
    patch({ mode });
  },
  setQueueDepth(queueDepth: number): void {
    patch({ queueDepth });
  },
  setBrowserOffline(browserOffline: boolean): void {
    patch({
      browserOffline,
      // Browser link down is the strongest OFFLINE signal. Link back up means
      // RECONNECTING until the queue has actually drained.
      mode: browserOffline ? 'OFFLINE' : snapshot.mode === 'OFFLINE' ? 'RECONNECTING' : snapshot.mode,
    });
  },
  setApiUnreachable(apiUnreachable: boolean): void {
    patch({
      apiUnreachable,
      mode: apiUnreachable ? 'OFFLINE' : snapshot.mode === 'OFFLINE' && !snapshot.browserOffline ? 'RECONNECTING' : snapshot.mode,
    });
  },
  noteSyncSuccess(): void {
    patch({ lastSyncAt: new Date().toISOString(), lastSyncError: null, mode: 'ONLINE' });
  },
  noteSyncFailure(message: string): void {
    patch({ lastSyncError: message, mode: snapshot.browserOffline ? 'OFFLINE' : 'SYNC_ERROR' });
  },
  noteSyncStart(): void {
    patch({ mode: 'SYNCING', lastSyncError: null });
  },
  noteConflict(notice: Omit<ConflictNotice, 'at'>): void {
    patch({ conflicts: [...snapshot.conflicts, { ...notice, at: new Date().toISOString() }] });
  },
  noteDropped(notice: Omit<ConflictNotice, 'at'>): void {
    patch({ dropped: [...snapshot.dropped, { ...notice, at: new Date().toISOString() }] });
  },
  noteCacheRead(): void {
    patch({ lastCacheReadAt: new Date().toISOString() });
  },
};

/**
 * True when a mutation must NOT be dispatched but captured instead. Checked
 * before every mutation request — the guarantee rests on this: an entry is
 * only queued when the request is known never to have left the device, so a
 * replay can never duplicate a write that actually committed.
 */
export function mustQueueWhileOffline(): boolean {
  const state = connectivity.getSnapshot();
  return state.browserOffline || state.mode === 'OFFLINE';
}