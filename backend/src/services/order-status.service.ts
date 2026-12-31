import { OrderStatusTransitionError } from '../errors/AppError.js';
import type { OrderStatusValue } from '../validators/order.validators.js';

/**
 * Order lifecycle — docs 07/15 state machine (identical to frontend
 * utils/status.ts nextOrderActions):
 *
 *   PENDING → PREPARING → READY → SERVED → COMPLETED
 *   any non-terminal → CANCELLED;  COMPLETED/CANCELLED terminal.
 *
 * Java console offers staff only READY/SERVED/COMPLETED/CANCELLED from any
 * status (no PREPARING, no validation — Main.java:309-320); the legacy API
 * accepted any status string. This service implements the documented product
 * rule that both docs and the UI enforce (Phase 6 requirement: no arbitrary
 * transitions). Same-status updates are idempotent no-ops (Java allowed
 * re-setting the current status harmlessly).
 */
const VALID_TRANSITIONS: Record<OrderStatusValue, readonly OrderStatusValue[]> = {
  PENDING: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function isTerminal(status: OrderStatusValue): boolean {
  return status === 'COMPLETED' || status === 'CANCELLED';
}

export function nextStatuses(status: OrderStatusValue): readonly OrderStatusValue[] {
  return VALID_TRANSITIONS[status];
}

/** Throws 409 INVALID_ORDER_STATUS_TRANSITION when `to` is not reachable from `from`. */
export function assertTransition(from: OrderStatusValue, to: OrderStatusValue): void {
  if (from === to) return;
  if (!VALID_TRANSITIONS[from].includes(to)) throw new OrderStatusTransitionError(from, to);
}
