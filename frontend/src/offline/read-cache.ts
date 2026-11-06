import { connectivity } from './connectivity';
import { offlineStorage, type CacheRecord } from './idb';

/**
 * READ CACHE (Novelty 8) — what "offline" actually shows.
 *
 * Every successful GET is mirrored here with its fetch time. When the network
 * dies, reads fall back to the stored body instead of an empty screen — but
 * ONLY within the TTL, because a two-hour-old table occupancy that looks live
 * is worse than an honest "cannot reach the server" error.
 *
 * The freshness obligation stays with the UI: connectivity records the moment
 * a cached read was served (lastCacheReadAt) so the badge can say the view is
 * cached rather than current.
 */

/** Cached reads older than this are not served — show the offline error instead. */
export const READ_CACHE_TTL_MS = 15 * 60 * 1000;

const CACHE_STORE = 'cache';
/** Bound the store: trimming runs on write, keeping only the TTL window. */
const MAX_ENTRIES = 300;

export async function cacheWrite(path: string, body: unknown): Promise<void> {
  const record: CacheRecord = { key: path, body, fetchedAt: Date.now() };
  try {
    await offlineStorage.put(CACHE_STORE, record);
    await trim();
  } catch {
    // A cache write must never break the request that triggered it.
  }
}

/**
 * Returns a still-fresh cached body, or null. Stale entries are deleted on
 * sight so they can never be served later by a clock change or a bug.
 */
export async function cacheRead(path: string): Promise<CacheRecord | null> {
  try {
    const record = await offlineStorage.get<CacheRecord>(CACHE_STORE, path);
    if (!record) return null;
    if (Date.now() - record.fetchedAt > READ_CACHE_TTL_MS) {
      await offlineStorage.delete(CACHE_STORE, path);
      return null;
    }
    connectivity.noteCacheRead();
    return record;
  } catch {
    return null;
  }
}

async function trim(): Promise<void> {
  const cutoff = Date.now() - READ_CACHE_TTL_MS;
  const all = await offlineStorage.all<CacheRecord>(CACHE_STORE);
  const expired = all.filter((record) => record.fetchedAt < cutoff);
  const expiredKeys = new Set(expired.map((record) => record.key));

  // Over cap: drop the oldest entries until within budget.
  const survivors = all.filter((record) => !expiredKeys.has(record.key)).sort((a, b) => b.fetchedAt - a.fetchedAt);
  for (const record of survivors.slice(MAX_ENTRIES)) expiredKeys.add(record.key);

  for (const key of expiredKeys) {
    await offlineStorage.delete(CACHE_STORE, key);
  }
}