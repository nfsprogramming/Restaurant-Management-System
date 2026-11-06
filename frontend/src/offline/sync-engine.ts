import { http } from '../api/client';
import { connectivity } from './connectivity';
import { listQueuedMutations, removeQueuedMutation, syncQueueDepth } from './mutation-queue';

/**
 * SYNC ENGINE (Novelty 8) — drains the offline queue through POST /sync.
 *
 * DELIVERY MODEL: at-least-once transport, exactly-once effect. Entries are
 * only removed after the server has answered for them (applied, duplicate,
 * conflict or non-retryable failed). If the connection dies mid-flight the
 * entries stay and are re-sent — the server's idempotency keys collapse the
 * replay, so a timeout can never double-apply a change.
 *
 * RESULT HANDLING (per server outcome):
 *   applied / duplicate  → entry done, remove
 *   conflict             → server state was newer; entry removed and surfaced
 *   failed retryable     → kept for the backoff retry
 *   failed non-retryable → removed and surfaced (a retry cannot succeed)
 *   pending              → first delivery still running server-side; kept
 */

/** Mirrors SYNC_MAX_OPERATIONS_PER_REQUEST (backend default). */
const BATCH_LIMIT = 25;
/** Safety valve: at most this many batches per flush. */
const MAX_BATCHES_PER_FLUSH = 10;
const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000];

interface SyncOperationResult {
  key: string;
  operation: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'failed' | 'pending';
  errorCode?: string;
  message?: string;
  retryable?: boolean;
}

interface SyncBatchResult {
  summary: { total: number };
  results: SyncOperationResult[];
}

let flushing = false;
let retryAttempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;

function clearRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryAttempt = 0;
}

function scheduleRetry(): void {
  if (retryTimer !== null) return;
  const delay = BACKOFF_MS[Math.min(retryAttempt, BACKOFF_MS.length - 1)]!;
  retryAttempt += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flush();
  }, delay);
}

function applyResult(result: SyncOperationResult): Promise<void> | void {
  switch (result.status) {
    case 'applied':
    case 'duplicate':
      return removeQueuedMutation(result.key);
    case 'conflict':
      connectivity.noteConflict({
        key: result.key,
        operation: result.operation,
        message: result.message ?? 'The server already holds newer state for this change.',
      });
      return removeQueuedMutation(result.key);
    case 'failed':
      if (result.retryable) {
        // Kept for the next backoff attempt; the outcome is already recorded.
        return;
      }
      connectivity.noteDropped({
        key: result.key,
        operation: result.operation,
        message: result.message ?? result.errorCode ?? 'The server rejected this queued change.',
      });
      return removeQueuedMutation(result.key);
    case 'pending':
      // The first delivery is still executing server-side. Re-sending would be
      // safe (same key), but hammering it is not — wait for the next cycle.
      return;
  }
}

async function flush(): Promise<void> {
  if (flushing) return;
  const state = connectivity.getSnapshot();
  if (state.browserOffline) return;

  flushing = true;
  connectivity.noteSyncStart();
  try {
    for (let batchIndex = 0; batchIndex < MAX_BATCHES_PER_FLUSH; batchIndex += 1) {
      const entries = (await listQueuedMutations()).slice(0, BATCH_LIMIT);
      if (entries.length === 0) break;

      const response = await http.post<SyncBatchResult>(
        '/sync',
        {
          operations: entries.map((entry) => ({
            key: entry.key,
            operation: entry.operation,
            payload: entry.payload,
            queuedAt: entry.queuedAt,
          })),
        },
        // No timeout override available on http: the default 10s applies, and
        // that is fine — a timed-out flush is replayed under the same keys.
      );

      for (const result of response.results) {
        await applyResult(result);
      }

      const remaining = await listQueuedMutations();
      if (remaining.length === 0) break;
      if (remaining.length === entries.length) {
        // Nothing moved: every remaining entry is pending/retryable — wait.
        break;
      }
    }

    await syncQueueDepth();
    const remaining = await listQueuedMutations();
    if (remaining.length === 0) {
      clearRetry();
      connectivity.noteSyncSuccess();
    } else {
      // Transport worked; leftovers are retryable or pending. Stay ONLINE (the
      // badge still shows the queue depth) and come back after a backoff.
      connectivity.setMode('ONLINE');
      scheduleRetry();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    connectivity.noteSyncFailure(message);
    scheduleRetry();
  } finally {
    flushing = false;
  }
}

/** Manual or programmatic request to drain now (badge button, online event). */
export function requestSync(): void {
  if (connectivity.getSnapshot().queueDepth === 0) {
    clearRetry();
    return;
  }
  void flush();
}

/**
 * Re-evaluates the queue after a session change (login, session restore).
 * The queue is session-scoped, so the depth badge must be recomputed for the
 * new scope — and if that scope has entries waiting (a returning operator who
 * queued changes before logging out), they drain immediately.
 */
export function resumeOfflineSession(): void {
  void syncQueueDepth().then(() => {
    if (connectivity.getSnapshot().queueDepth > 0) requestSync();
  });
}

/**
 * Boots the engine: restores queue depth from storage, wires the browser
 * online event, and drains anything left over from a previous session.
 */
export async function initSyncEngine(): Promise<void> {
  if (initialized) return;
  initialized = true;

  await syncQueueDepth();

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      connectivity.setBrowserOffline(false);
      connectivity.setMode('RECONNECTING');
      requestSync();
    });
    window.addEventListener('offline', () => {
      connectivity.setBrowserOffline(true);
      clearRetry();
    });
    connectivity.setBrowserOffline(navigator.onLine === false);
  }

  // The API can come back while the browser never noticed it was down (server
  // restart, not a link drop): the client flips OFFLINE → RECONNECTING on the
  // first successful response, and that transition must drain the queue too.
  connectivity.subscribe(() => {
    const state = connectivity.getSnapshot();
    if (state.mode === 'RECONNECTING' && state.queueDepth > 0 && !state.browserOffline) {
      requestSync();
    }
  });

  if (connectivity.getSnapshot().queueDepth > 0 && navigator.onLine !== false) {
    requestSync();
  }
}