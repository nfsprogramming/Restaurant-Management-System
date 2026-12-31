import * as kitchenRepo from '../repositories/kitchen.repository.js';
import { toOrder, type OrderDto } from '../models/dto.js';
import type { KitchenOrdersQuery } from '../validators/kitchen.validators.js';
import type { OrderStatusValue } from '../validators/order.validators.js';

/**
 * Kitchen queue service. The board (doc 15 "Kitchen Workflow") shows exactly
 * the 4 non-terminal columns; terminal states are excluded unless explicitly
 * requested via ?status=. Output reuses the legacy Order DTO — the same shape
 * GET /orders returns, so the future Kitchen UI consumes one consistent model.
 *
 * Status CHANGES are not handled here: they go through OrderService.
 * setOrderStatus (the actual transition API — doc 13: "Kitchen board |
 * GET /api/orders (poll), PUT /api/orders/:id/status"), which centralizes the
 * state machine, CAS concurrency guard, and table-release side effects.
 */
export const BOARD_STATUSES: readonly OrderStatusValue[] = ['PENDING', 'PREPARING', 'READY', 'SERVED'];

export async function listKitchenQueue(query: KitchenOrdersQuery): Promise<OrderDto[]> {
  const statuses: readonly OrderStatusValue[] = query.status ? [query.status] : BOARD_STATUSES;
  const rows = await kitchenRepo.listKitchenOrders(statuses);
  return rows.map(toOrder);
}
