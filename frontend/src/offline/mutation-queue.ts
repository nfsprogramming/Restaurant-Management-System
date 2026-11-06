import { sessionScope } from '../api/client';
import { connectivity, mustQueueWhileOffline } from './connectivity';
import { OfflineQueuedError } from './errors';
import { generateQueueKey, offlineStorage, type QueuedOperation, type QueueRecord } from './idb';

/**
 * MUTATION QUEUE (Novelty 8).
 *
 * A queued entry is a promise to POST /sync later with the SAME idempotency
 * key, so the server can collapse a replay into the stored response of the
 * first delivery. Keys are generated here, at capture time, and never reused
 * for a different payload — the server rejects a key whose operation changed.
 *
 * Entries are SESSION-SCOPED: the badge count and the drain both only ever see
 * the current user's entries, so logging out on a shared device cannot replay
 * the previous operator's writes (and logging back in resumes them).
 */

const QUEUE_STORE = 'queue';

function isCurrentScope(entry: QueueRecord): boolean {
  return (entry.scope ?? 'anon') === sessionScope();
}

async function refreshDepth(): Promise<void> {
  const all = await offlineStorage.all<QueueRecord>(QUEUE_STORE);
  connectivity.setQueueDepth(all.filter(isCurrentScope).length);
}

export async function enqueueMutation(
  operation: QueuedOperation,
  payload: unknown,
): Promise<string> {
  const record: QueueRecord = {
    key: generateQueueKey(),
    operation,
    payload,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    scope: sessionScope(),
  };
  await offlineStorage.put(QUEUE_STORE, record);
  await refreshDepth();
  return record.key;
}

/** FIFO list of the current session's queued mutations (other scopes invisible). */
export async function listQueuedMutations(): Promise<QueueRecord[]> {
  const records = await offlineStorage.all<QueueRecord>(QUEUE_STORE);
  return records
    .filter(isCurrentScope)
    .sort((a, b) => Date.parse(a.queuedAt) - Date.parse(b.queuedAt));
}

export async function removeQueuedMutation(key: string): Promise<void> {
  await offlineStorage.delete(QUEUE_STORE, key);
  await refreshDepth();
}

/** Re-syncs the store's depth counter (boot, session change, storage fallback). */
export async function syncQueueDepth(): Promise<void> {
  await refreshDepth();
}

/**
 * The single funnel every offline-capable mutation goes through.
 *
 * ONLINE: executes the real request; a network failure mid-flight surfaces as
 * a plain error and is deliberately NOT queued — the request may have reached
 * the server, and queueing it could apply the change twice. Only requests
 * known to never have been dispatched are queued.
 */
export async function executeOrQueue<T>(
  operation: QueuedOperation,
  payload: unknown,
  execute: () => Promise<T>,
): Promise<T> {
  if (mustQueueWhileOffline()) {
    const key = await enqueueMutation(operation, payload);
    throw new OfflineQueuedError(operation, key);
  }
  return execute();
}