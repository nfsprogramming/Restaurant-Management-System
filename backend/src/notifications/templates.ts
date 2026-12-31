import type { AnyDomainEvent } from '../services/event.service.js';

/**
 * Notification content templates — centralized message construction (§58).
 *
 * Java has NO templates (no notification system at all), so these are
 * Node-native plain-text renderings of the three domain events. Channel =
 * IN_APP only: there is no HTML surface anywhere (no email), therefore
 * §59/§60 HTML/script injection cannot occur — and every variable is a
 * server-generated id, enum value, integer, or amount (no free-form user text
 * is ever interpolated).
 */
export const NOTIFICATION_TYPES = [
  'ORDER_CREATED',
  'ORDER_STATUS_CHANGED',
  'PAYMENT_SUCCESS',
  'FLOW_ALERT',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationContent {
  type: NotificationType;
  title: string;
  message: string;
  /** Structured extras for the frontend (ids/numbers/enums only — no PII). */
  data: Record<string, unknown>;
}

export function renderNotification(event: AnyDomainEvent): NotificationContent {
  switch (event.eventType) {
    case 'restaurant.order.created': {
      const p = event.payload;
      return {
        type: 'ORDER_CREATED',
        title: `New order ${p.orderId}`,
        message: `Table ${p.tableNumber} - ${p.itemCount} item(s)`,
        data: { orderId: p.orderId, tableNumber: p.tableNumber },
      };
    }
    case 'restaurant.order.status_changed': {
      const p = event.payload;
      return {
        type: 'ORDER_STATUS_CHANGED',
        title: `Order ${p.orderId} ${p.to}`,
        message: `Table ${p.tableNumber}: ${p.from} -> ${p.to}`,
        data: { orderId: p.orderId, tableNumber: p.tableNumber, from: p.from, to: p.to },
      };
    }
    case 'restaurant.payment.success': {
      const p = event.payload;
      return {
        type: 'PAYMENT_SUCCESS',
        title: `Payment received for ${p.orderId}`,
        message: `${p.transactionId}: ${p.amount.toFixed(2)} (${p.method})`,
        data: { orderId: p.orderId, transactionId: p.transactionId, method: p.method, amount: p.amount },
      };
    }
    case 'restaurant.order.flow_alert': {
      const p = event.payload;
      const minutes = Math.floor(p.elapsedSeconds / 60);
      const seconds = p.elapsedSeconds % 60;
      return {
        type: 'FLOW_ALERT',
        title: `Order ${p.orderId} delayed at ${p.stage}`,
        message: `Stage ${p.stage} at ${minutes}m ${String(seconds).padStart(2, '0')}s exceeded the ${Math.round(p.thresholdSeconds / 60)}m operational threshold.`,
        data: {
          orderId: p.orderId,
          tableNumber: p.tableNumber,
          stage: p.stage,
          elapsedSeconds: p.elapsedSeconds,
          thresholdSeconds: p.thresholdSeconds,
        },
      };
    }
  }
}
