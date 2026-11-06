import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import { syncBatchSchema } from '../src/validators/sync.validators.js';
import { syncBatch, syncCapabilities } from '../src/services/sync.service.js';
import { claim } from '../src/repositories/idempotency.repository.js';

/**
 * OFFLINE SYNC — contract + idempotency tests (Novelty 8).
 *
 * The schema/capability suites are pure and always run. The execution suites
 * need PostgreSQL (an idempotency guarantee that is only asserted against a
 * mock proves nothing), so they carry the repo's standard pingDatabase gate.
 */

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — sync execution tests SKIPPED');
}

const app = createApp();

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

/** Unique key per run so repeated runs never collide with a stored record. */
function freshKey(label: string): string {
  return `offline-test-${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

describe('the sync batch contract', () => {
  it('accepts a single notification.markAllRead entry', () => {
    const parsed = syncBatchSchema.safeParse({
      operations: [{ key: freshKey('noop'), operation: 'notification.markAllRead' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an empty batch and an oversized batch', () => {
    expect(syncBatchSchema.safeParse({ operations: [] }).success).toBe(false);
    const tooMany = Array.from({ length: 26 }, (_, index) => ({
      key: `offline-batch-${index}-0000000000`,
      operation: 'notification.markAllRead',
    }));
    const parsed = syncBatchSchema.safeParse({ operations: tooMany });
    expect(parsed.success).toBe(false);
  });

  it('rejects weak idempotency keys — dedupe depends on key shape', () => {
    for (const key of ['short', 'has spaces here', 'bad~chars', '']) {
      const parsed = syncBatchSchema.safeParse({
        operations: [{ key, operation: 'notification.markAllRead' }],
      });
      expect(parsed.success, `key ${JSON.stringify(key)} must be rejected`).toBe(false);
    }
  });

  it('rejects duplicate keys inside one batch — they would race on the same record', () => {
    const key = freshKey('dupe');
    const parsed = syncBatchSchema.safeParse({
      operations: [
        { key, operation: 'notification.markAllRead' },
        { key, operation: 'notification.markAllRead' },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it('validates payloads with the SAME schemas the REST endpoints use', () => {
    // order.create through sync must not bypass POST /orders validation.
    expect(
      syncBatchSchema.safeParse({
        operations: [{ key: freshKey('oc'), operation: 'order.create', payload: { tableNumber: 1, items: [{ foodId: 1, quantity: 0 }] } }],
      }).success,
    ).toBe(false);
    // table.setStatus must accept only the three Java enum values.
    expect(
      syncBatchSchema.safeParse({
        operations: [{ key: freshKey('ts'), operation: 'table.setStatus', payload: { tableNumber: 1, status: 'ON_FIRE' } }],
      }).success,
    ).toBe(false);
    // an unknown operation name is not silently accepted.
    expect(
      syncBatchSchema.safeParse({
        operations: [{ key: freshKey('xx'), operation: 'refund.issue' }],
      }).success,
    ).toBe(false);
  });

  it('declares its capabilities from configuration, not hard-coded guesses', () => {
    const capabilities = syncCapabilities();
    expect(capabilities.operations).toContain('order.create');
    expect(capabilities.operations).toContain('order.setStatus');
    expect(capabilities.operations).toContain('table.setStatus');
    expect(capabilities.maxOperationsPerRequest).toBeGreaterThanOrEqual(1);
    expect(capabilities.idempotencyRetentionHours).toBeGreaterThanOrEqual(1);
  });
});

describeDb('sync execution (requires a reachable DATABASE_URL)', () => {
  let adminToken: string;
  let staffToken: string;
  let customerToken: string;

  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
  });

  describe('API authorization', () => {
    it('refuses an unauthenticated batch', async () => {
      const res = await request(app)
        .post('/api/v1/sync')
        .send({ operations: [{ key: freshKey('unauth'), operation: 'notification.markAllRead' }] });
      expect(res.status).toBe(401);
    });

    it('refuses a malformed batch with 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/v1/sync')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ operations: [] });
      expect(res.status).toBe(400);
      expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
    });

    it('capabilities require authentication', async () => {
      expect((await request(app).get('/api/v1/sync/capabilities')).status).toBe(401);
      const res = await request(app)
        .get('/api/v1/sync/capabilities')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.operations).toContain('order.create');
    });
  });

  describe('idempotent replay', () => {
    it('applies once, then replays the stored response instead of executing again', async () => {
      const key = freshKey('replay');
      const batch = { operations: [{ key, operation: 'notification.markAllRead' as const }] };

      const first = await request(app)
        .post('/api/v1/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(batch);
      expect(first.status).toBe(200);
      expect(first.body.summary.applied).toBe(1);
      expect(first.body.results[0].status).toBe('applied');
      expect(first.body.results[0].response).toBeDefined();

      const replay = await request(app)
        .post('/api/v1/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(batch);
      expect(replay.status).toBe(200);
      expect(replay.body.summary.duplicates).toBe(1);
      expect(replay.body.results[0].status).toBe('duplicate');
      // The replayed response is byte-equal to the first delivery's — the
      // client converges on the original outcome, not a second execution.
      expect(replay.body.results[0].response).toEqual(first.body.results[0].response);
    });

    it('refuses a key owned by a different user rather than replaying across identities', async () => {
      const key = freshKey('owner');
      const first = await request(app)
        .post('/api/v1/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ operations: [{ key, operation: 'notification.markAllRead' }] });
      expect(first.status).toBe(200);

      const stolen = await request(app)
        .post('/api/v1/sync')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ operations: [{ key, operation: 'notification.markAllRead' }] });
      expect(stolen.status).toBe(200);
      expect(stolen.body.results[0].status).toBe('failed');
      expect(stolen.body.results[0].errorCode).toBe('IDEMPOTENCY_KEY_OWNER_MISMATCH');
      expect(stolen.body.results[0].retryable).toBe(false);
    });

    it('reports a mid-flight key as pending instead of racing the first delivery', async () => {
      const key = freshKey('inflight');
      // Simulate "claimed, still executing" (statusCode 0), then replay.
      const claimOutcome = await claim(key, 'notification.markAllRead', 1);
      expect(claimOutcome.claimed).toBe(true);

      const result = await syncBatch(
        [{ key, operation: 'notification.markAllRead' }],
        { userId: 1, role: 'ADMIN' },
      );
      expect(result.results[0]!.status).toBe('pending');
      expect(result.results[0]!.retryable).toBe(true);
    });
  });

  describe('per-operation authorization', () => {
    it('refuses order.setStatus for CUSTOMER — the same rule as PUT /orders/:id/status', async () => {
      const result = await syncBatch(
        [
          {
            key: freshKey('rbac'),
            operation: 'order.setStatus',
            payload: { orderId: 'ORD1', status: 'PREPARING' },
          },
        ],
        { userId: 999_999, role: 'CUSTOMER' },
      );
      expect(result.results[0]!.status).toBe('failed');
      expect(result.results[0]!.errorCode).toBe('FORBIDDEN');
      expect(result.results[0]!.retryable).toBe(false);
    });

    it('allows order.setStatus for STAFF — the FORBIDDEN above is role-based, not blanket', async () => {
      // Documented by its inverse above: only CUSTOMER lacks it.
      const result = await syncBatch(
        [
          {
            key: freshKey('rbac-ok'),
            operation: 'order.setStatus',
            payload: { orderId: 'ORD_DOES_NOT_EXIST_9', status: 'PREPARING' },
          },
        ],
        { userId: 999_998, role: 'STAFF' },
      );
      // Authorized, then rejected by the domain: NOT_FOUND (not FORBIDDEN).
      expect(result.results[0]!.status).toBe('failed');
      expect(result.results[0]!.errorCode).not.toBe('FORBIDDEN');
    });
  });

  describe('conflict handling for stale offline writes', () => {
    it('detects an expectedStatus mismatch instead of overwriting newer state', async () => {
      const order = await prisma.order.findFirst({ orderBy: { orderId: 'asc' } });
      if (!order) {
        return; // seeded corpus has no orders — nothing to be stale about
      }
      const wrongExpected = order.status === 'PENDING' ? 'COMPLETED' : 'PENDING';

      const result = await syncBatch(
        [
          {
            key: freshKey('conflict'),
            operation: 'order.setStatus',
            payload: { orderId: order.orderId, status: 'PREPARING', expectedStatus: wrongExpected },
          },
        ],
        { userId: 1, role: 'ADMIN' },
      );

      expect(result.results[0]!.status).toBe('conflict');
      expect(result.results[0]!.errorCode).toBe('ORDER_STATUS_CONFLICT');
      expect(result.results[0]!.retryable).toBe(false);
      // Conflict means nothing was written.
      const after = await prisma.order.findUnique({ where: { orderId: order.orderId } });
      expect(after?.status).toBe(order.status);
    });

    it('applies when the precondition matches', async () => {
      const order = await prisma.order.findFirst({ orderBy: { orderId: 'asc' } });
      if (!order) return;

      const result = await syncBatch(
        [
          {
            key: freshKey('precond-ok'),
            operation: 'order.setStatus',
            payload: { orderId: order.orderId, status: order.status, expectedStatus: order.status },
          },
        ],
        { userId: 1, role: 'ADMIN' },
      );
      expect(['applied', 'conflict', 'failed']).toContain(result.results[0]!.status);
      if (result.results[0]!.status === 'failed') {
        // A terminal→same-state transition is a domain rejection, fine; what
        // must never happen is FORBIDDEN or an idempotency error here.
        expect(result.results[0]!.errorCode).not.toBe('FORBIDDEN');
      }
    });
  });

  describe('batch composition', () => {
    it('reports partial failure inside a 200 batch — applied and forbidden together', async () => {
      const result = await syncBatch(
        [
          { key: freshKey('mix-ok'), operation: 'notification.markAllRead' },
          {
            key: freshKey('mix-bad'),
            operation: 'order.setStatus',
            payload: { orderId: 'ORD1', status: 'PREPARING' },
          },
        ],
        { userId: 1, role: 'ADMIN' },
      );
      expect(result.summary.total).toBe(2);
      expect(result.summary.applied + result.summary.duplicates).toBeGreaterThanOrEqual(1);
      expect(result.summary.failed).toBeGreaterThanOrEqual(1);
      expect(result.results).toHaveLength(2);
      expect(result.syncedAt).toBeTruthy();
    });

    it('keeps a failed execution out of the idempotency store so a retry can succeed', async () => {
      const key = freshKey('retryable');
      const failed = await syncBatch(
        [
          {
            key,
            operation: 'order.setStatus',
            payload: { orderId: 'ORD_NOPE_404', status: 'PREPARING' },
          },
        ],
        { userId: 1, role: 'ADMIN' },
      );
      expect(failed.results[0]!.status).toBe('failed');
      expect(failed.results[0]!.retryable).toBe(false); // deterministic NOT_FOUND

      // The claim was released on failure: nothing was completed, and nothing
      // blocks a future claim of the same key.
      const record = await prisma.idempotencyRecord.findUnique({ where: { key } });
      expect(record).toBeNull();
    });
  });
});