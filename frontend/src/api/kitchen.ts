import { http } from './client';
import type { KitchenLoad, Order, OrderStatus } from './types';

/**
 * GET /kitchen/orders — the purpose-built queue endpoint. Without a status
 * filter the backend returns exactly the four non-terminal board statuses
 * (PENDING, PREPARING, READY, SERVED); ?status= narrows to one column.
 */
export function listKitchenQueue(status?: OrderStatus): Promise<Order[]> {
  return http.get<Order[]>('/kitchen/orders', status ? { status } : undefined);
}

export const getKitchenOrders = listKitchenQueue;

/**
 * GET /kitchen/load — Novelty 2 predictive kitchen load aggregate: measured
 * current load, baseline-v1 prediction at the server-configured horizons,
 * dispersion-based uncertainty and deterministic evidence explanations.
 * 503 (PREDICTION_UNAVAILABLE) means the current kitchen state could not be
 * read — the caller must show the failure honestly (no fake values).
 */
export function getKitchenLoad(): Promise<KitchenLoad> {
  return http.get<KitchenLoad>('/kitchen/load');
}
