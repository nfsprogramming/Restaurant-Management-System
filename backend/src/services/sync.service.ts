import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { logger } from '../config/logger.js';
import * as orderService from './order.service.js';
import * as tableService from './table.service.js';
import * as notificationService from './notification.service.js';
import * as idempotency from '../repositories/idempotency.repository.js';
import type { Role } from '../types/auth.types.js';
import type {
  SyncOperation,
  SyncOperationInput,
  SyncResultStatus,
} from '../validators/sync.validators.js';

/**
 * OFFLINE SYNC EXECUTOR (Novelty 8).
 *
 * One batch, one result per operation, HTTP 200 for the batch itself — partial
 * failure is a per-operation outcome, because "3 applied, 1 conflicted" is the
 * useful signal and a whole-batch error would discard the 3 that worked.
 *
 * Per operation:
 *
 *   claim key ─┬─ already completed → `duplicate` + the STORED response (the
 *              │                     client converges without a re-execution)
 *              ├─ still claimed (statusCode 0) → `pending` (first delivery is
 *              │                     mid-flight; replay must wait, not race)
 *              └─ newly claimed → authorize → execute → complete → `applied`
 *                                                  └ precondition failed →
 *                                                    `conflict` (nothing written)
 *
 * FAILURE SEMANTICS: only SUCCESS is recorded idempotently. A failed execution
 * is NOT written to the store, so a retry after the cause is fixed still works;
 * failures carry `retryable` to tell the client whether to keep or drop the
 * queued entry.
 */

const OPERATION_ROLES: Record<SyncOperation, readonly Role[]> = {
  // Mirrors POST /orders: STAFF + CUSTOMER.
  'order.create': ['STAFF', 'CUSTOMER'],
  // Mirrors PUT /orders/:orderId/status: ADMIN + STAFF.
  'order.setStatus': ['ADMIN', 'STAFF'],
  // Mirrors PUT /tables/:tableNumber/status: ADMIN + STAFF.
  'table.setStatus': ['ADMIN', 'STAFF'],
  // Own notifications: any authenticated user (same rule as the REST routes).
  'notification.markRead': ['ADMIN', 'STAFF', 'CUSTOMER'],
  'notification.markAllRead': ['ADMIN', 'STAFF', 'CUSTOMER'],
};

export interface SyncContext {
  userId: number;
  role: Role;
}

export interface SyncOperationResult {
  key: string;
  operation: SyncOperation;
  status: SyncResultStatus;
  /** The recorded response on duplicates, the executed response on success. */
  response?: unknown;
  /** Machine-readable reason on conflict/failure. */
  errorCode?: string;
  message?: string;
  /** True when the client should keep the entry queued and retry later. */
  retryable?: boolean;
}

export interface SyncBatchResult {
  summary: {
    total: number;
    applied: number;
    duplicates: number;
    conflicts: number;
    failed: number;
    pending: number;
  };
  results: SyncOperationResult[];
  syncedAt: string;
}

type Handler = (payload: unknown, ctx: SyncContext) => Promise<unknown>;

/**
 * Handlers are one-line delegations to the services the REST controllers
 * already call. No handler opens a Prisma transaction directly, so sync and
 * the normal endpoints share identical business rules.
 */
const HANDLERS: Record<SyncOperation, Handler> = {
  'order.create': (payload, ctx) =>
    orderService.createOrder(payload as Parameters<typeof orderService.createOrder>[0], {
      id: ctx.userId,
      role: ctx.role,
      username: '',
    }),
  'order.setStatus': (payload, ctx) => {
    const { orderId, status, expectedStatus } = payload as {
      orderId: string;
      status: string;
      expectedStatus?: string;
    };
    return applyOrderStatus(orderId, status, expectedStatus, ctx);
  },
  'table.setStatus': (payload) => {
    const { tableNumber, status, expectedStatus } = payload as {
      tableNumber: number;
      status: string;
      expectedStatus?: string;
    };
    return applyTableStatus(tableNumber, status, expectedStatus);
  },
  'notification.markRead': (payload, ctx) => {
    const { notificationId } = payload as { notificationId: number };
    return notificationService.markRead(ctx.userId, notificationId);
  },
  'notification.markAllRead': (_payload, ctx) => notificationService.markAllRead(ctx.userId),
};

/** Optimistic precondition + the normal service path (transition rules intact). */
async function applyOrderStatus(
  orderId: string,
  status: string,
  expectedStatus: string | undefined,
  _ctx: SyncContext,
): Promise<unknown> {
  if (expectedStatus !== undefined) {
    const current = await orderService.getOrder(orderId);
    if (current.status !== expectedStatus) {
      throw new SyncConflictError(
        'ORDER_STATUS_CONFLICT',
        `Order ${orderId} is ${current.status} on the server but the offline copy expected ${expectedStatus}. The newer state wins; refresh and re-decide.`,
        { currentStatus: current.status, expectedStatus },
      );
    }
  }
  return orderService.setOrderStatus(orderId, { status: status as never });
}

async function applyTableStatus(
  tableNumber: number,
  status: string,
  expectedStatus: string | undefined,
): Promise<unknown> {
  if (expectedStatus !== undefined) {
    const current = await tableService.getTable(tableNumber);
    if (current.status !== expectedStatus) {
      throw new SyncConflictError(
        'TABLE_STATUS_CONFLICT',
        `Table ${tableNumber} is ${current.status} on the server but the offline copy expected ${expectedStatus}. The newer state wins.`,
        { currentStatus: current.status, expectedStatus },
      );
    }
  }
  return tableService.setTableStatus(tableNumber, { status: status as never });
}

/**
 * A precondition failure — deliberately distinct from a validation error: the
 * operation is well-formed, the world simply moved on while the client was
 * offline. Nothing was written, and the client should discard the stale entry
 * rather than retry it.
 */
export class SyncConflictError extends AppError {
  readonly conflict: Record<string, unknown>;
  constructor(code: string, message: string, conflict: Record<string, unknown>) {
    super(409, code, message);
    this.name = 'SyncConflictError';
    this.conflict = conflict;
  }
}

function assertAuthorized(operation: SyncOperation, ctx: SyncContext): void {
  if (!OPERATION_ROLES[operation].includes(ctx.role)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Role ${ctx.role} may not perform ${operation} through sync.`,
    );
  }
}

async function executeOne(entry: SyncOperationInput, ctx: SyncContext): Promise<SyncOperationResult> {
  const base = { key: entry.key, operation: entry.operation };

  const claim = await idempotency.claim(entry.key, entry.operation, ctx.userId);

  if (!claim.claimed) {
    const { record } = claim;

    // A key claimed by a DIFFERENT user must never replay their response into
    // this session. Refuse rather than leak.
    if (record.userId !== ctx.userId) {
      return {
        ...base,
        status: 'failed',
        errorCode: 'IDEMPOTENCY_KEY_OWNER_MISMATCH',
        message: 'This idempotency key belongs to a different user.',
        retryable: false,
      };
    }

    if (record.operation !== entry.operation) {
      return {
        ...base,
        status: 'failed',
        errorCode: 'IDEMPOTENCY_KEY_OPERATION_MISMATCH',
        message: `Key ${entry.key} was first used for ${record.operation}, not ${entry.operation}.`,
        retryable: false,
      };
    }

    if (record.statusCode === idempotency.CLAIMED_STATUS) {
      // First delivery still executing — do not run a second copy.
      return { ...base, status: 'pending', retryable: true };
    }

    return { ...base, status: 'duplicate', response: record.response };
  }

  try {
    assertAuthorized(entry.operation, ctx);
    const response = await HANDLERS[entry.operation](entry.payload, ctx);
    await idempotency.complete(entry.key, 200, response);
    return { ...base, status: 'applied', response };
  } catch (err) {
    // A failed execution must not leave the claim behind: the client was told
    // `retryable` where applicable, and a retry has to be able to re-claim.
    await idempotency.release(entry.key).catch((releaseErr) => {
      logger.warn({ err: releaseErr, key: entry.key }, 'idempotency release failed');
    });
    if (err instanceof SyncConflictError) {
      return {
        ...base,
        status: 'conflict',
        errorCode: err.code,
        message: err.message,
        retryable: false,
      };
    }
    if (err instanceof AppError) {
      // Domain rules rejected it (bad transition, unavailable table, not
      // found…). Deterministic: a retry without a state change will fail the
      // same way, so the client should surface it, not loop on it.
      return {
        ...base,
        status: 'failed',
        errorCode: err.code,
        message: err.message,
        retryable: err.statusCode >= 500,
      };
    }
    logger.error({ err, operation: entry.operation, key: entry.key }, 'sync operation failed');
    return {
      ...base,
      status: 'failed',
      errorCode: 'SYNC_EXECUTION_ERROR',
      message: 'The operation failed unexpectedly and may succeed on retry.',
      retryable: true,
    };
  }
}

/** POST /sync — executes a batch, oldest queued entry first. */
export async function syncBatch(
  operations: SyncOperationInput[],
  ctx: SyncContext,
): Promise<SyncBatchResult> {
  // Stable order: the client queue is FIFO, and applying out of order could
  // run "set status back to PREPARING" before "set to READY".
  const ordered = [...operations].sort((a, b) => {
    const left = a.queuedAt ? Date.parse(a.queuedAt) : 0;
    const right = b.queuedAt ? Date.parse(b.queuedAt) : 0;
    if (left !== right) return left - right;
    return 0;
  });

  const results: SyncOperationResult[] = [];
  for (const entry of ordered) {
    results.push(await executeOne(entry, ctx));
  }

  const summary = {
    total: results.length,
    applied: results.filter((result) => result.status === 'applied').length,
    duplicates: results.filter((result) => result.status === 'duplicate').length,
    conflicts: results.filter((result) => result.status === 'conflict').length,
    failed: results.filter((result) => result.status === 'failed').length,
    pending: results.filter((result) => result.status === 'pending').length,
  };

  // Fire-and-forget retention sweep; a pruning failure must never fail a sync.
  void idempotency.pruneExpired().catch((err) => {
    logger.warn({ err }, 'idempotency prune failed');
  });

  return { summary, results, syncedAt: new Date().toISOString() };
}

/** Supported operations + limits, so a client can self-describe its queue. */
export function syncCapabilities(): {
  operations: SyncOperation[];
  maxOperationsPerRequest: number;
  idempotencyRetentionHours: number;
} {
  return {
    operations: Object.keys(OPERATION_ROLES) as SyncOperation[],
    maxOperationsPerRequest: env.SYNC_MAX_OPERATIONS_PER_REQUEST,
    idempotencyRetentionHours: env.IDEMPOTENCY_RETENTION_HOURS,
  };
}