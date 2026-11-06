import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * OFFLINE-FIRST TESTS (Novelty 8) — the offline layer is pure logic over the
 * memory storage fallback (jsdom has no IndexedDB), so every guarantee can be
 * asserted without a browser or a server:
 *   - connectivity state machine transitions
 *   - executeOrQueue's queue-only-when-never-dispatched rule
 *   - read cache TTL
 *   - sync result handling (applied/duplicate/conflict/failed/pending)
 *
 * Modules keep singleton state (queue, mode, timers), so every test starts
 * from a fresh module registry via vi.resetModules() + dynamic import.
 */

const originalFetch = global.fetch;

// oxlint-disable-next-line no-explicit-any -- test helper: members are asserted immediately
async function fresh(...modules: string[]): Promise<Record<string, any>> {
  vi.resetModules();
  const out: Record<string, unknown> = {};
  for (const specifier of modules) {
    Object.assign(out, await import(specifier));
  }
  return out;
}

afterEach(() => {
  global.fetch = originalFetch;
  vi.useRealTimers();
});

describe('offline/connectivity', () => {
  it('starts online with an empty queue', async () => {
    const { connectivity } = await fresh('./connectivity');
    const state = connectivity.getSnapshot();
    expect(state.mode).toBe('ONLINE');
    expect(state.queueDepth).toBe(0);
    expect(state.browserOffline).toBe(false);
  });

  it('browser offline forces OFFLINE; link back moves to RECONNECTING', async () => {
    const { connectivity, mustQueueWhileOffline } = await fresh('./connectivity');
    expect(mustQueueWhileOffline()).toBe(false);

    connectivity.setBrowserOffline(true);
    expect(connectivity.getSnapshot().mode).toBe('OFFLINE');
    expect(mustQueueWhileOffline()).toBe(true);

    connectivity.setBrowserOffline(false);
    expect(connectivity.getSnapshot().mode).toBe('RECONNECTING');
    // RECONNECTING is the link-back state: the queue drains, it does not grow.
    expect(mustQueueWhileOffline()).toBe(false);
  });

  it('an unreachable API reads as OFFLINE even though the browser is online', async () => {
    const { connectivity, mustQueueWhileOffline } = await fresh('./connectivity');

    connectivity.setApiUnreachable(true);
    expect(connectivity.getSnapshot().mode).toBe('OFFLINE');
    expect(connectivity.getSnapshot().apiUnreachable).toBe(true);
    expect(mustQueueWhileOffline()).toBe(true);

    // First successful response proves the API is back.
    connectivity.setApiUnreachable(false);
    expect(connectivity.getSnapshot().mode).toBe('RECONNECTING');
  });

  it('sync start/success/failure update mode and stamps', async () => {
    const { connectivity } = await fresh('./connectivity');

    connectivity.noteSyncStart();
    expect(connectivity.getSnapshot().mode).toBe('SYNCING');

    connectivity.noteSyncSuccess();
    expect(connectivity.getSnapshot().mode).toBe('ONLINE');
    expect(connectivity.getSnapshot().lastSyncAt).not.toBeNull();
    expect(connectivity.getSnapshot().lastSyncError).toBeNull();

    connectivity.noteSyncFailure('boom');
    expect(connectivity.getSnapshot().mode).toBe('SYNC_ERROR');
    expect(connectivity.getSnapshot().lastSyncError).toBe('boom');

    // While the browser itself is offline, a failed sync is not a separate
    // state — the link is down and that is the honest label.
    connectivity.setBrowserOffline(true);
    connectivity.noteSyncFailure('boom');
    expect(connectivity.getSnapshot().mode).toBe('OFFLINE');
  });

  it('no-op patches do not wake subscribers', async () => {
    const { connectivity } = await fresh('./connectivity');
    const listener = vi.fn();
    connectivity.subscribe(listener);

    connectivity.setQueueDepth(0); // already 0
    expect(listener).not.toHaveBeenCalled();

    connectivity.setQueueDepth(2);
    expect(listener).toHaveBeenCalledTimes(1);

    connectivity.setQueueDepth(2); // unchanged
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('conflict and dropped notices accumulate for the UI to surface', async () => {
    const { connectivity } = await fresh('./connectivity');
    connectivity.noteConflict({ key: 'k1', operation: 'order.setStatus', message: 'server newer' });
    connectivity.noteConflict({ key: 'k2', operation: 'table.setStatus', message: 'server newer' });
    connectivity.noteDropped({ key: 'k3', operation: 'order.create', message: 'table missing' });

    const state = connectivity.getSnapshot();
    expect(state.conflicts).toHaveLength(2);
    expect(state.dropped).toHaveLength(1);
    expect(state.conflicts[0]).toMatchObject({ key: 'k1', operation: 'order.setStatus', message: 'server newer' });
    expect(state.conflicts[0]?.at).toBeTruthy();
    expect(state.dropped[0]?.message).toBe('table missing');
  });
});

describe('offline/read-cache', () => {
  it('serves a fresh entry and records the cache read', async () => {
    const { connectivity, cacheWrite, cacheRead } = await fresh('./connectivity', './read-cache');
    await cacheWrite('/tables', { tables: 3 });

    const record = await cacheRead('/tables');
    expect(record?.body).toEqual({ tables: 3 });
    expect(connectivity.getSnapshot().lastCacheReadAt).not.toBeNull();
  });

  it('returns null for an unknown key without recording a read', async () => {
    const { connectivity, cacheRead } = await fresh('./connectivity', './read-cache');
    expect(await cacheRead('/never-written')).toBeNull();
    expect(connectivity.getSnapshot().lastCacheReadAt).toBeNull();
  });

  it('refuses to serve and deletes an entry older than the TTL', async () => {
    const { connectivity, cacheWrite, cacheRead, READ_CACHE_TTL_MS } = await fresh(
      './connectivity',
      './read-cache',
    );
    vi.useFakeTimers();
    const start = Date.parse('2026-01-01T12:00:00.000Z');
    vi.setSystemTime(new Date(start));
    await cacheWrite('/orders', { orders: 1 });

    // Exactly at the TTL boundary: still served.
    vi.setSystemTime(new Date(start + READ_CACHE_TTL_MS));
    expect(await cacheRead('/orders')).not.toBeNull();
    const afterFreshRead = connectivity.getSnapshot().lastCacheReadAt;
    expect(afterFreshRead).not.toBeNull();

    // Past the TTL: refused, and deleted so no later read can find it.
    vi.setSystemTime(new Date(start + READ_CACHE_TTL_MS + 1));
    expect(await cacheRead('/orders')).toBeNull();
    expect(await cacheRead('/orders')).toBeNull();
    // A refused stale read must not claim a cached value was served.
    expect(connectivity.getSnapshot().lastCacheReadAt).toBe(afterFreshRead);
  });
});

describe('offline/mutation-queue', () => {
  it('captures the mutation offline and throws OfflineQueuedError instead of executing', async () => {
    const { connectivity, executeOrQueue, listQueuedMutations, isOfflineQueuedError } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
    );
    connectivity.setBrowserOffline(true);
    const execute = vi.fn().mockResolvedValue('should-not-run');

    await expect(
      executeOrQueue('order.setStatus', { orderId: 7, status: 'COOKING' }, execute),
    ).rejects.toSatisfy((error: unknown) => isOfflineQueuedError(error));

    expect(execute).not.toHaveBeenCalled();
    const queued = await listQueuedMutations();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      operation: 'order.setStatus',
      payload: { orderId: 7, status: 'COOKING' },
    });
    expect(queued[0]?.key.startsWith('offline-')).toBe(true);
    expect(connectivity.getSnapshot().queueDepth).toBe(1);
  });

  it('executes directly while online and queues nothing', async () => {
    const { executeOrQueue, listQueuedMutations } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
    );
    const execute = vi.fn().mockResolvedValue('created');

    await expect(executeOrQueue('order.create', { items: [] }, execute)).resolves.toBe('created');

    expect(execute).toHaveBeenCalledTimes(1);
    expect(await listQueuedMutations()).toHaveLength(0);
  });

  it('a mid-flight network failure while online is NOT queued', async () => {
    // The request may have reached the server: queueing it here could apply
    // the same change twice. Only requests known never to have been
    // dispatched are captured.
    const { executeOrQueue, listQueuedMutations } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
    );
    const execute = vi.fn().mockRejectedValue(new Error('connection reset'));

    await expect(executeOrQueue('order.create', { items: [] }, execute)).rejects.toThrow('connection reset');
    expect(await listQueuedMutations()).toHaveLength(0);
  });

  it('drains strictly FIFO by queuedAt', async () => {
    const { enqueueMutation, listQueuedMutations } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
    );
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
    await enqueueMutation('order.create', { seq: 1 });
    vi.setSystemTime(new Date('2026-01-01T12:00:05.000Z'));
    await enqueueMutation('order.setStatus', { seq: 2 });
    vi.setSystemTime(new Date('2026-01-01T12:00:03.000Z'));
    await enqueueMutation('table.setStatus', { seq: 3 });

    const queued = await listQueuedMutations();
    expect(queued.map((entry) => (entry.payload as { seq: number }).seq)).toEqual([1, 3, 2]);
  });

  it('scopes queued entries to the session that created them', async () => {
    const { connectivity, enqueueMutation, listQueuedMutations, syncQueueDepth } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
    );
    const session = (id: number) =>
      JSON.stringify({ user: { id, username: `u${id}`, role: 'STAFF' }, token: 't' });

    try {
      localStorage.setItem('rms.session', session(1));
      await enqueueMutation('order.create', { owner: 1 });
      expect(await listQueuedMutations()).toHaveLength(1);
      expect(connectivity.getSnapshot().queueDepth).toBe(1);

      // Logout: the anon scope owns nothing of user 1's queue.
      localStorage.removeItem('rms.session');
      expect(await listQueuedMutations()).toHaveLength(0);
      await syncQueueDepth(); // the refresh logout performs
      expect(connectivity.getSnapshot().queueDepth).toBe(0);

      // A different user on the same device sees nothing either.
      localStorage.setItem('rms.session', session(2));
      expect(await listQueuedMutations()).toHaveLength(0);
      await syncQueueDepth();
      expect(connectivity.getSnapshot().queueDepth).toBe(0);

      // The original operator returns: their entry is intact and drainable.
      localStorage.setItem('rms.session', session(1));
      await syncQueueDepth();
      expect(await listQueuedMutations()).toHaveLength(1);
      expect(connectivity.getSnapshot().queueDepth).toBe(1);
    } finally {
      localStorage.removeItem('rms.session');
    }
  });
});

describe('offline/sync-engine', () => {
  function syncResponse(results: Record<string, unknown>[]): Response {
    return {
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ summary: { total: results.length }, results })),
    } as Response;
  }

  /**
   * A flush that ends with leftovers schedules a backoff retry against the
   * module-level timer; removing the entries and calling requestSync with an
   * empty queue clears it (requestSync short-circuits to clearRetry at depth 0).
   */
  async function cancelPendingRetry(
    mutationQueue: { removeQueuedMutation(key: string): Promise<void>; listQueuedMutations(): Promise<{ key: string }[]> },
    syncEngine: { requestSync(): void },
  ): Promise<void> {
    for (const entry of await mutationQueue.listQueuedMutations()) {
      await mutationQueue.removeQueuedMutation(entry.key);
    }
    syncEngine.requestSync();
  }

  it('drains the queue through POST /sync and records the sync', async () => {
    const { connectivity, enqueueMutation, listQueuedMutations, initSyncEngine } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
      './sync-engine',
    );
    const keyA = await enqueueMutation('order.create', { a: 1 });
    const keyB = await enqueueMutation('order.setStatus', { b: 2 });

    global.fetch = vi.fn().mockResolvedValue(
      syncResponse([
        { key: keyA, operation: 'order.create', status: 'applied' },
        { key: keyB, operation: 'order.setStatus', status: 'duplicate' },
      ]),
    ) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(async () => {
      expect(await listQueuedMutations()).toHaveLength(0);
      expect(connectivity.getSnapshot().mode).toBe('ONLINE');
      expect(connectivity.getSnapshot().lastSyncAt).not.toBeNull();
      expect(connectivity.getSnapshot().lastSyncError).toBeNull();
    });

    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const body = JSON.parse(init.body as string) as { operations: { key: string }[] };
    expect(body.operations.map((operation) => operation.key)).toEqual([keyA, keyB]);
  });

  it('removes a conflict and surfaces it — the server state won', async () => {
    const { connectivity, enqueueMutation, listQueuedMutations, initSyncEngine } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
      './sync-engine',
    );
    const key = await enqueueMutation('order.setStatus', { orderId: 3, status: 'DELIVERED' });
    global.fetch = vi.fn().mockResolvedValue(
      syncResponse([{ key, operation: 'order.setStatus', status: 'conflict', message: 'order already DELIVERED' }]),
    ) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(async () => {
      expect(connectivity.getSnapshot().conflicts).toHaveLength(1);
      expect(await listQueuedMutations()).toHaveLength(0);
      expect(connectivity.getSnapshot().mode).toBe('ONLINE');
    });

    expect(connectivity.getSnapshot().conflicts[0]).toMatchObject({
      key,
      operation: 'order.setStatus',
      message: 'order already DELIVERED',
    });
  });

  it('keeps a retryable failure for the backoff retry', async () => {
    const {
      connectivity,
      enqueueMutation,
      listQueuedMutations,
      removeQueuedMutation,
      initSyncEngine,
      requestSync,
    } = await fresh('./connectivity', './errors', './idb', './mutation-queue', './sync-engine');
    const key = await enqueueMutation('order.create', { c: 3 });
    global.fetch = vi.fn().mockResolvedValue(
      syncResponse([{ key, operation: 'order.create', status: 'failed', retryable: true, message: 'database busy' }]),
    ) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(() => {
      expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
      expect(connectivity.getSnapshot().mode).toBe('ONLINE'); // transport worked, leftovers remain
    });

    expect((await listQueuedMutations()).map((entry) => entry.key)).toEqual([key]);
    expect(connectivity.getSnapshot().dropped).toHaveLength(0);
    expect(connectivity.getSnapshot().conflicts).toHaveLength(0);

    await cancelPendingRetry({ removeQueuedMutation, listQueuedMutations }, { requestSync });
  });

  it('drops a non-retryable failure and surfaces it as dropped', async () => {
    const { connectivity, enqueueMutation, listQueuedMutations, initSyncEngine } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
      './sync-engine',
    );
    const key = await enqueueMutation('order.setStatus', { orderId: 9, status: 'CANCELLED' });
    global.fetch = vi.fn().mockResolvedValue(
      syncResponse([
        { key, operation: 'order.setStatus', status: 'failed', retryable: false, message: 'order not found' },
      ]),
    ) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(async () => {
      expect(connectivity.getSnapshot().dropped).toHaveLength(1);
      expect(await listQueuedMutations()).toHaveLength(0);
      expect(connectivity.getSnapshot().mode).toBe('ONLINE');
    });

    expect(connectivity.getSnapshot().dropped[0]).toMatchObject({ key, message: 'order not found' });
  });

  it('keeps a pending entry until the server answers it', async () => {
    const {
      connectivity,
      enqueueMutation,
      listQueuedMutations,
      removeQueuedMutation,
      initSyncEngine,
      requestSync,
    } = await fresh('./connectivity', './errors', './idb', './mutation-queue', './sync-engine');
    const key = await enqueueMutation('table.setStatus', { tableNumber: 2, status: 'OCCUPIED' });
    global.fetch = vi.fn().mockResolvedValue(
      syncResponse([{ key, operation: 'table.setStatus', status: 'pending' }]),
    ) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(() => {
      expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
      expect(connectivity.getSnapshot().mode).toBe('ONLINE');
    });

    expect((await listQueuedMutations()).map((entry) => entry.key)).toEqual([key]);
    expect(connectivity.getSnapshot().conflicts).toHaveLength(0);
    expect(connectivity.getSnapshot().dropped).toHaveLength(0);

    await cancelPendingRetry({ removeQueuedMutation, listQueuedMutations }, { requestSync });
  });

  it('a transport failure marks SYNC_ERROR, keeps the entry, and records why', async () => {
    const {
      connectivity,
      enqueueMutation,
      listQueuedMutations,
      removeQueuedMutation,
      initSyncEngine,
      requestSync,
    } = await fresh('./connectivity', './errors', './idb', './mutation-queue', './sync-engine');
    const key = await enqueueMutation('notification.markRead', { notificationId: 5 });
    global.fetch = vi.fn().mockRejectedValue(new TypeError('network down')) as unknown as typeof fetch;

    await initSyncEngine();
    await vi.waitFor(() => {
      expect(connectivity.getSnapshot().mode).toBe('SYNC_ERROR');
      expect(connectivity.getSnapshot().lastSyncError).toContain('Cannot reach the server');
    });

    expect((await listQueuedMutations()).map((entry) => entry.key)).toEqual([key]);

    await cancelPendingRetry({ removeQueuedMutation, listQueuedMutations }, { requestSync });
  });

  it('does not POST while the browser is offline', async () => {
    const { connectivity, enqueueMutation, initSyncEngine, requestSync } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
      './sync-engine',
    );
    global.fetch = vi.fn() as unknown as typeof fetch;

    // Boot with an empty queue, then take the link down the way the app does:
    // the browser 'offline' event.
    await initSyncEngine();
    window.dispatchEvent(new Event('offline'));
    expect(connectivity.getSnapshot().mode).toBe('OFFLINE');

    await enqueueMutation('order.create', { d: 4 });
    requestSync();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(global.fetch).not.toHaveBeenCalled();
    expect(connectivity.getSnapshot().mode).toBe('OFFLINE');
  });

  it("never drains another session's queued entries", async () => {
    const { connectivity, enqueueMutation, listQueuedMutations, initSyncEngine, requestSync } = await fresh(
      './connectivity',
      './errors',
      './idb',
      './mutation-queue',
      './sync-engine',
    );
    // User 1 queues a write, then the session ends on this shared device.
    localStorage.setItem(
      'rms.session',
      JSON.stringify({ user: { id: 1, username: 'u1', role: 'STAFF' }, token: 't' }),
    );
    const key = await enqueueMutation('order.setStatus', { orderId: 4, status: 'COOKING' });
    localStorage.removeItem('rms.session');

    global.fetch = vi.fn() as unknown as typeof fetch;
    await initSyncEngine(); // anon scope: depth 0
    requestSync();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Nothing was sent for a queue this session does not own.
    expect(global.fetch).not.toHaveBeenCalled();
    expect(connectivity.getSnapshot().queueDepth).toBe(0);

    // User 1 comes back: the entry survived and is visible again.
    localStorage.setItem(
      'rms.session',
      JSON.stringify({ user: { id: 1, username: 'u1', role: 'STAFF' }, token: 't' }),
    );
    try {
      expect((await listQueuedMutations()).map((entry) => entry.key)).toEqual([key]);
    } finally {
      localStorage.removeItem('rms.session');
    }
  });
});

describe('offline/errors', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('OfflineQueuedError carries the operation and queue key', async () => {
    const { OfflineQueuedError, isOfflineQueuedError } = await import('./errors');
    const error = new OfflineQueuedError('order.create', 'offline-abc');
    expect(error.operation).toBe('order.create');
    expect(error.queueKey).toBe('offline-abc');
    expect(error.message).toContain('queued');
    expect(isOfflineQueuedError(error)).toBe(true);
    expect(isOfflineQueuedError(new Error('plain'))).toBe(false);
  });
});
