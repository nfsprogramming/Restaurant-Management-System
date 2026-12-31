import { http } from './client';
import { executeOrQueue } from '../offline/mutation-queue';
import type { CreateOrderPayload, Order, OrderStatus } from './types';

export function listOrders(): Promise<Order[]> {
  return http.get<Order[]>('/orders');
}

export function getOrder(orderId: string): Promise<Order> {
  return http.get<Order>(`/orders/${orderId}`);
}

/**
 * POST /orders — offline-capable (Novelty 8). While offline the payload is
 * captured with an idempotency key and this rejects with OfflineQueuedError;
 * callers must branch on it instead of expecting an order id that does not
 * exist yet.
 */
export function createOrder(payload: CreateOrderPayload): Promise<Order> {
  return executeOrQueue('order.create', payload, () => http.post<Order>('/orders', payload));
}

/**
 * PUT /orders/:id/status — offline-capable (Novelty 8).
 *
 * `expectedStatus` is the status the client last SAW. It travels only through
 * the offline queue (the REST contract has no such field): if the server moved
 * on while the device was away, the sync layer reports a conflict instead of
 * silently overwriting newer state.
 */
export function setOrderStatus(
  orderId: string,
  status: OrderStatus,
  expectedStatus?: OrderStatus,
): Promise<Order> {
  const payload = { orderId, status, expectedStatus };
  return executeOrQueue('order.setStatus', payload, () =>
    http.put<Order>(`/orders/${orderId}/status`, { status }),
  );
}