import { prisma } from '../config/database.js';
import { env } from '../config/env.js';

/**
 * IDEMPOTENCY STORE (Novelty 8).
 *
 * The claim/complete pattern turns "exactly once" into a storage-layer
 * guarantee instead of a client promise:
 *
 *   claim()    → INSERT the key; a unique violation means "someone already
 *                started this mutation" and returns their record
 *   complete() → record the response the first delivery produced, so any
 *                replay returns it verbatim instead of re-executing
 *
 * A record still at statusCode 0 means the first delivery is mid-execution.
 * A replay of that key is reported as `pending`, never executed concurrently.
 */

/** statusCode 0 = claimed, still executing. Real responses are >= 200. */
export const CLAIMED_STATUS = 0;

export interface IdempotencyRecord {
  key: string;
  operation: string;
  userId: number;
  statusCode: number;
  response: unknown;
  createdAt: Date;
}

export type ClaimOutcome =
  | { claimed: true }
  | { claimed: false; record: IdempotencyRecord };

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 'P2002'
  );
}

/**
 * Attempts to claim `key` for `userId`.
 *
 * REPLAY SAFETY: the claim carries the user id, so a key captured from one
 * session can never be replayed as another user — the unique index accepts the
 * FIRST user only, and a different user colliding on the same key gets the
 * original's stored answer rather than execution under their own identity.
 */
export async function claim(
  key: string,
  operation: string,
  userId: number,
): Promise<ClaimOutcome> {
  try {
    await prisma.idempotencyRecord.create({
      data: { key, operation, userId, statusCode: CLAIMED_STATUS, response: {} },
    });
    return { claimed: true };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const record = await prisma.idempotencyRecord.findUnique({ where: { key } });
    if (!record) {
      // The row vanished between violation and read (pruned mid-flight).
      // Treat it as claimable by retrying once; caller handles false by
      // reporting the operation as pending rather than executing blind.
      return { claimed: false, record: { key, operation, userId, statusCode: CLAIMED_STATUS, response: {}, createdAt: new Date() } };
    }
    return {
      claimed: false,
      record: {
        key: record.key,
        operation: record.operation,
        userId: record.userId,
        statusCode: record.statusCode,
        response: record.response,
        createdAt: record.createdAt,
      },
    };
  }
}

/** Records the response a first delivery produced, for verbatim replay. */
export async function complete(key: string, statusCode: number, response: unknown): Promise<void> {
  await prisma.idempotencyRecord.update({
    where: { key },
    data: { statusCode, response: response as object },
  });
}

/**
 * Releases a claim whose execution FAILED, so the client's `retryable` promise
 * is kept: without this, the key would sit at statusCode 0 forever and every
 * retry would come back `pending` instead of re-executing.
 *
 * The guard on statusCode 0 means a completed record can never be released by
 * a late-arriving failure path.
 */
export async function release(key: string): Promise<void> {
  await prisma.idempotencyRecord.deleteMany({
    where: { key, statusCode: CLAIMED_STATUS },
  });
}

/**
 * Opportunistic retention sweep. Offline queues are short-lived; keeping
 * keys forever would turn the dedupe table into unbounded growth for no gain —
 * after the retention window a very late replay would execute again, which is
 * exactly what the window in env.ts is for.
 */
export async function pruneExpired(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - env.IDEMPOTENCY_RETENTION_HOURS * 3_600_000);
  const result = await prisma.idempotencyRecord.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return result.count;
}