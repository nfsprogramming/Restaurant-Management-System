import { randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';
import type { OrderStatus } from '../generated/prisma/client.js';

/**
 * In-process domain event bus — NODE_NATIVE_ENHANCEMENT (documented in
 * PHASE-11-EVENT-ARCHITECTURE.md).
 *
 * Java has NO event system (grep over backend/*.java: zero matches — the only
 * "alert" strings are System.out.println console prints), so there is nothing
 * to migrate and NO external infrastructure is introduced (no Kafka/RabbitMQ/
 * Redis/NATS — §10/§88). The bus is a lightweight synchronous dispatcher:
 *
 *   business transaction COMMITS  →  publish()  →  handlers (in-process)
 *
 * - Publishes happen strictly AFTER the Prisma transaction commits (§11) —
 *   never inside the transaction, so a failing handler can never roll back
 *   or corrupt business state.
 * - Handlers are awaited in registration order for deterministic tests, but
 *   handler errors are caught + logged and NEVER propagate to the business
 *   call (§50/§71): notifications are downstream effects only.
 * - No outbox, no retries, no queues: Java has none and reliable delivery of
 *   advisory notifications is not required (§12 OUTBOX = NOT_USED).
 * - occurredAt is ISO-8601 UTC — the only time value this system produces
 *   (orders themselves still carry no timestamps).
 */
export const DOMAIN_EVENT_TYPES = [
  'restaurant.order.created',
  'restaurant.order.status_changed',
  'restaurant.payment.success',
  // Novelty 3 — operational bottleneck alert (evaluated post-commit from
  // recorded lifecycle events; delivered as IN_APP rows like every other
  // event — no new provider, docs/novelty-3/07-REALTIME-INTEGRATION.md).
  'restaurant.order.flow_alert',
] as const;

export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export interface OrderCreatedPayload {
  orderId: string;
  tableNumber: number;
  itemCount: number;
}

export interface OrderStatusChangedPayload {
  orderId: string;
  tableNumber: number;
  from: OrderStatus;
  to: OrderStatus;
}

export interface PaymentSuccessPayload {
  orderId: string;
  transactionId: string;
  method: string;
  amount: number;
}

export interface OrderFlowAlertPayload {
  orderId: string;
  tableNumber: number;
  stage: string;
  elapsedSeconds: number;
  thresholdSeconds: number;
}

export type DomainEventPayloads = {
  'restaurant.order.created': OrderCreatedPayload;
  'restaurant.order.status_changed': OrderStatusChangedPayload;
  'restaurant.payment.success': PaymentSuccessPayload;
  'restaurant.order.flow_alert': OrderFlowAlertPayload;
};

export interface DomainEvent<TType extends DomainEventType = DomainEventType> {
  /** Unique per publish (UUID v4) — logging correlation + idempotency key. */
  eventId: string;
  eventType: TType;
  /** ISO-8601 UTC instant of publication. */
  occurredAt: string;
  payload: DomainEventPayloads[TType];
}

/**
 * Discriminated union of concrete events (`DomainEvent<'a'> | DomainEvent<'b'> …`).
 * The default-generic `DomainEvent` does NOT correlate eventType with payload;
 * this mapped union gives consumers full narrowing on `switch (event.eventType)`.
 */
export type AnyDomainEvent = { [K in DomainEventType]: DomainEvent<K> }[DomainEventType];

export type DomainEventHandler = (event: AnyDomainEvent) => void | Promise<void>;

const handlers = new Map<DomainEventType, Set<DomainEventHandler>>();

/** Register a handler; returns an unsubscribe function. */
export function subscribe(eventType: DomainEventType, handler: DomainEventHandler): () => void {
  let set = handlers.get(eventType);
  if (!set) {
    set = new Set();
    handlers.set(eventType, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

/**
 * Publish an event AFTER commit. Awaits handlers sequentially; a throwing or
 * rejecting handler is logged and skipped — publish never rejects, so the
 * business response is unaffected (notifications must not be authoritative).
 */
export async function publish<TType extends DomainEventType>(
  eventType: TType,
  payload: DomainEventPayloads[TType],
): Promise<DomainEvent<TType>> {
  const event: DomainEvent<TType> = {
    eventId: randomUUID(),
    eventType,
    occurredAt: new Date().toISOString(),
    payload,
  };
  logger.info({ eventId: event.eventId, eventType, payload: event.payload }, 'domain event published');

  for (const handler of handlers.get(eventType) ?? []) {
    try {
      // Safe: TType is always one of DomainEventType, so the concrete event
      // is a member of AnyDomainEvent (TS cannot prove it through the generic).
      await handler(event as AnyDomainEvent);
    } catch (err) {
      logger.error(
        { eventId: event.eventId, eventType, err },
        'domain event handler failed (business transaction already committed)',
      );
    }
  }
  return event;
}
