/**
 * OFFLINE STORAGE (Novelty 8) — IndexedDB with an in-memory fallback.
 *
 * Two stores live in one database:
 *   cache — GET responses with their fetch time (read-through when offline)
 *   queue — mutations captured while offline, each with an idempotency key
 *
 * The in-memory fallback is not a convenience: jsdom has no IndexedDB, private
 * browsing can refuse it, and a storage failure must degrade to "offline works
 * for this session" rather than crash the app. Every call site therefore gets
 * a store that always succeeds.
 */

export interface CacheRecord {
  /** Absolute API path incl. query, e.g. '/orders?page=1'. */
  key: string;
  body: unknown;
  fetchedAt: number;
}

export interface QueueRecord {
  /** Client-generated idempotency key — the server dedupes on exactly this. */
  key: string;
  operation: QueuedOperation;
  payload: unknown;
  /** ISO timestamp; the server applies a batch oldest-first by this field. */
  queuedAt: string;
  attempts: number;
  /**
   * Session scope that created the entry ('u<id>' | 'anon') — mirrors the
   * read-cache scoping. The queue a user drains is only ever their own, so a
   * shared device never replays someone else's writes under the new session.
   */
  scope: string;
}

export const QUEUED_OPERATIONS = [
  'order.create',
  'order.setStatus',
  'table.setStatus',
  'notification.markRead',
  'notification.markAllRead',
] as const;

export type QueuedOperation = (typeof QUEUED_OPERATIONS)[number];

interface StoreBackend {
  get<T>(store: string, key: string): Promise<T | null>;
  put(store: string, record: { key: string }): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  all<T>(store: string): Promise<T[]>;
}

const STORES = ['cache', 'queue'] as const;
const DB_NAME = 'rms-offline';
const DB_VERSION = 1;

/** Map-backed backend used when IndexedDB is missing or refuses to open. */
function memoryBackend(): StoreBackend {
  const stores = new Map<string, Map<string, unknown>>(STORES.map((name) => [name, new Map()]));
  const bucket = (store: string): Map<string, unknown> => {
    let map = stores.get(store);
    if (!map) {
      map = new Map();
      stores.set(store, map);
    }
    return map;
  };
  return {
    async get<T>(store: string, key: string) {
      return (bucket(store).get(key) as T | undefined) ?? null;
    },
    async put(store: string, record: { key: string }) {
      bucket(store).set(record.key, record);
    },
    async delete(store: string, key: string) {
      bucket(store).delete(key);
    },
    async all<T>(store: string) {
      return [...bucket(store).values()] as T[];
    },
  };
}

function idbBackend(db: IDBDatabase): StoreBackend {
  function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
  }

  return {
    async get<T>(store: string, key: string) {
      const tx = db.transaction(store, 'readonly');
      const result = await requestAsPromise(tx.objectStore(store).get(key));
      return (result as T | undefined) ?? null;
    },
    async put(store: string, record: { key: string }) {
      const tx = db.transaction(store, 'readwrite');
      await requestAsPromise(tx.objectStore(store).put(record));
    },
    async delete(store: string, key: string) {
      const tx = db.transaction(store, 'readwrite');
      await requestAsPromise(tx.objectStore(store).delete(key));
    },
    async all<T>(store: string) {
      const tx = db.transaction(store, 'readonly');
      const result = await requestAsPromise(tx.objectStore(store).getAll());
      return result as T[];
    },
  };
}

let backendPromise: Promise<StoreBackend> | null = null;

function backend(): Promise<StoreBackend> {
  if (!backendPromise) {
    backendPromise = (async () => {
      if (typeof indexedDB === 'undefined') return memoryBackend();
      try {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const open = indexedDB.open(DB_NAME, DB_VERSION);
          open.onupgradeneeded = () => {
            const database = open.result;
            if (!database.objectStoreNames.contains('cache')) database.createObjectStore('cache', { keyPath: 'key' });
            if (!database.objectStoreNames.contains('queue')) database.createObjectStore('queue', { keyPath: 'key' });
          };
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error ?? new Error('IndexedDB open failed'));
          open.onblocked = () => reject(new Error('IndexedDB open blocked'));
        });
        return idbBackend(db);
      } catch {
        // Private mode / quota / disabled storage — session-memory fallback.
        return memoryBackend();
      }
    })();
  }
  return backendPromise;
}

export const offlineStorage = {
  async get<T>(store: string, key: string): Promise<T | null> {
    return (await backend()).get<T>(store, key);
  },
  async put(store: string, record: { key: string }): Promise<void> {
    return (await backend()).put(store, record);
  },
  async delete(store: string, key: string): Promise<void> {
    return (await backend()).delete(store, key);
  },
  async all<T>(store: string): Promise<T[]> {
    return (await backend()).all<T>(store);
  },
};

/** Idempotency key: prefixed so it cannot collide with any other scheme. */
export function generateQueueKey(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `offline-${uuid}`;
}