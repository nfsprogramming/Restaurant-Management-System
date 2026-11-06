import type { QueuedOperation } from './idb';

/**
 * Thrown instead of a fabricated server response when a mutation was captured
 * by the offline queue. Call sites branch on it: no optimistic data is shown
 * (there is none to show — the server has not seen the change), the user is
 * told the change is queued, and any follow-up that needs a real id (order
 * created → navigate to it) simply does not happen yet.
 */
export class OfflineQueuedError extends Error {
  readonly operation: QueuedOperation;
  readonly queueKey: string;

  constructor(operation: QueuedOperation, queueKey: string) {
    super(
      `You are offline. This ${operation} was queued and will be sent automatically when the connection returns.`,
    );
    this.name = 'OfflineQueuedError';
    this.operation = operation;
    this.queueKey = queueKey;
  }
}

export function isOfflineQueuedError(value: unknown): value is OfflineQueuedError {
  return value instanceof OfflineQueuedError;
}