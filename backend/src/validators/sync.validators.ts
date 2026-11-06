import { z } from 'zod';
import { env } from '../config/env.js';
import {
  createOrderSchema,
  orderStatusSchema,
} from './order.validators.js';
import { tableStatusSchema } from './table.validators.js';

/**
 * OFFLINE SYNC CONTRACT (Novelty 8).
 *
 * The client queues the mutations it already performs elsewhere in the app —
 * no new mutation types exist just to look like a sync protocol. Each queued
 * entry carries a client-generated idempotency key; the server's storage-layer
 * unique constraint turns a replay into the STORED response of the first
 * delivery.
 *
 * Payloads reuse the exact Zod schemas the HTTP endpoints validate with, so a
 * mutation cannot bypass a rule by travelling through /sync instead.
 */

export const SYNC_OPERATIONS = [
  'order.create',
  'order.setStatus',
  'table.setStatus',
  'notification.markRead',
  'notification.markAllRead',
] as const;

export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

/**
 * Client-generated key: opaque to the server except for length/shape. The
 * frontend prefixes queued keys with "offline-" so a key collision with some
 * other idempotency scheme is structurally impossible.
 */
export const syncKeySchema = z
  .string()
  .min(8, 'idempotency key must be at least 8 characters')
  .max(128, 'idempotency key must be at most 128 characters')
  .regex(/^[A-Za-z0-9:_-]+$/, 'idempotency key may only contain letters, digits, ":", "-" and "_"');

const queuedAtSchema = z.iso.datetime({ offset: true }).optional();

const orderIdRefSchema = z
  .string()
  .regex(/^ord\d{1,10}$/i, 'orderId must look like ORD1001')
  .transform((value) => value.toUpperCase());

export const syncOperationSchema = z.discriminatedUnion('operation', [
  z.object({
    key: syncKeySchema,
    operation: z.literal('order.create'),
    payload: createOrderSchema,
    queuedAt: queuedAtSchema,
  }),
  z.object({
    key: syncKeySchema,
    operation: z.literal('order.setStatus'),
    payload: z.object({
      orderId: orderIdRefSchema,
      status: orderStatusSchema,
      /**
       * Optional optimistic precondition. When the client sends the status it
       * last SAW, a stale offline update is detected as a conflict instead of
       * silently overwriting newer state. Omitted → last-write-wins (the
       * transition rules still apply).
       */
      expectedStatus: orderStatusSchema.optional(),
    }),
    queuedAt: queuedAtSchema,
  }),
  z.object({
    key: syncKeySchema,
    operation: z.literal('table.setStatus'),
    payload: z.object({
      tableNumber: z.number().int().min(1).max(9999),
      status: tableStatusSchema,
      /** Same optimistic precondition as order.setStatus. */
      expectedStatus: tableStatusSchema.optional(),
    }),
    queuedAt: queuedAtSchema,
  }),
  z.object({
    key: syncKeySchema,
    operation: z.literal('notification.markRead'),
    payload: z.object({ notificationId: z.number().int().min(1) }),
    queuedAt: queuedAtSchema,
  }),
  z.object({
    key: syncKeySchema,
    operation: z.literal('notification.markAllRead'),
    payload: z.object({}).optional(),
    queuedAt: queuedAtSchema,
  }),
]);

export type SyncOperationInput = z.infer<typeof syncOperationSchema>;

export const syncBatchSchema = z.object({
  operations: z
    .array(syncOperationSchema)
    .min(1, 'operations must not be empty')
    .max(
      env.SYNC_MAX_OPERATIONS_PER_REQUEST,
      `operations must be at most ${env.SYNC_MAX_OPERATIONS_PER_REQUEST} per request`,
    )
    .refine(
      (operations) => new Set(operations.map((entry) => entry.key)).size === operations.length,
      'duplicate idempotency keys inside one batch are not allowed',
    ),
});

export type SyncBatch = z.infer<typeof syncBatchSchema>;

/** Per-operation outcome as reported back to the client. */
export const SYNC_RESULT_STATUSES = ['applied', 'duplicate', 'conflict', 'failed', 'pending'] as const;
export type SyncResultStatus = (typeof SYNC_RESULT_STATUSES)[number];