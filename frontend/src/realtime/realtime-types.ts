import type { OrderStatus, PaymentMethod, TableStatus } from '../api/types';

export type RealtimeConnectionState =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'FAILED';

export type RealtimeEventType =
  | 'ORDER_CREATED'
  | 'ORDER_STATUS_CHANGED'
  | 'PAYMENT_SUCCESS'
  | 'TABLE_STATUS_CHANGED'
  | 'TABLE_CREATED';

export interface OrderCreatedEventPayload {
  orderId: string;
  tableNumber: number;
}

export interface OrderStatusChangedEventPayload {
  orderId: string;
  tableNumber: number;
  from: OrderStatus;
  to: OrderStatus;
}

export interface PaymentSuccessEventPayload {
  orderId: string;
  amount: number;
  method: PaymentMethod;
}

export interface TableStatusChangedEventPayload {
  tableNumber: number;
  status: TableStatus;
}

export interface TableCreatedEventPayload {
  tableNumber: number;
  capacity: number;
}

export type RealtimeEventPayload =
  | OrderCreatedEventPayload
  | OrderStatusChangedEventPayload
  | PaymentSuccessEventPayload
  | TableStatusChangedEventPayload
  | TableCreatedEventPayload
  | Record<string, unknown>;

export interface RealtimeDomainEvent {
  id: number;
  eventId: string;
  type: RealtimeEventType | string;
  title: string;
  message: string;
  data: RealtimeEventPayload | null;
  createdAt: string;
}

export type InvalidationChannel =
  | 'orders'
  | 'kitchen'
  | 'tables'
  | 'dashboard'
  | 'billing'
  | 'notifications'
  /**
   * Novelty 10 Command Center. It is a downstream consumer of the same domain
   * events as the channels above — it introduces no new event type, it simply
   * needs one bounded refetch of its aggregated snapshot when any of them
   * fires.
   */
  | 'command-center';

export type InvalidationCallback = () => void;
