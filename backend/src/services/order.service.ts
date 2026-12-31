import { OrderStatusTransitionError } from '../errors/AppError.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/database.js';
import { ConflictError, NotFoundError, TableUnavailableError, ValidationError } from '../errors/AppError.js';
import { toOrder, type OrderDto } from '../models/dto.js';
import * as orderRepo from '../repositories/order.repository.js';
import * as orderItemRepo from '../repositories/order-item.repository.js';
import { priceLine, subtotalString } from './order-calculation.service.js';
import { assertTransition, isTerminal } from './order-status.service.js';
import { publish } from './event.service.js';
import { centsToDecimalString } from '../utils/money.js';
import type { CreateOrderInput, SetOrderStatusInput } from '../validators/order.validators.js';

/** Legacy array order = insertion order; ids are ORD<counter>, so numeric suffix sort. */
function insertionIndex(orderId: string): number {
  return Number(orderId.slice(3));
}

import type { AuthUser } from '../types/auth.types.js';
import { isHeldForSomeoneElse } from './reservation.service.js';

export async function listOrders(viewer?: AuthUser): Promise<OrderDto[]> {
  const rows = await orderRepo.listOrders(viewer?.role === 'CUSTOMER' ? viewer.id : undefined);
  rows.sort((a, b) => insertionIndex(a.orderId) - insertionIndex(b.orderId));
  return rows.map(toOrder);
}

export async function getOrder(orderId: string, viewer?: AuthUser): Promise<OrderDto> {
  const row = await orderRepo.findOrderById(orderId);
  // Another customer's order looks exactly like a missing one.
  if (!row || (viewer?.role === 'CUSTOMER' && row.customerId !== viewer.id)) throw new NotFoundError('Order');
  return toOrder(row);
}

/**
 * POST /orders — full Java createOrder flow (Main.java:252-292), atomic:
 *   claim table (AVAILABLE → OCCUPIED, else Java's exact error)
 *   → resolve menu items (must exist AND be available — Java line 274)
 *   → server-side price resolution (client prices ignored, §9)
 *   → generate ORD id → order + item snapshots → read back.
 * Any failure rolls back everything — no partial orders, table untouched (§28).
 */
export async function createOrder(input: CreateOrderInput, viewer?: AuthUser): Promise<OrderDto> {
  const customerId = viewer?.role === 'CUSTOMER' ? viewer.id : undefined;
  const row = await prisma.$transaction(async (tx) => {
    if (customerId !== undefined && (await isHeldForSomeoneElse(tx, input.tableNumber, customerId))) {
      throw new TableUnavailableError();
    }
    const claimed = await orderRepo.claimTable(tx, input.tableNumber);
    if (!claimed) throw new TableUnavailableError();

    const foodIds = [...new Set(input.items.map((item) => item.foodId))];
    const menuRows = await orderRepo.findMenuItems(tx, foodIds);
    const menuById = new Map(menuRows.map((menuItem) => [menuItem.id, menuItem]));
    for (const foodId of foodIds) {
      const menuItem = menuById.get(foodId);
      if (!menuItem || !menuItem.available) {
        throw new ValidationError('Invalid food ID.', [
          { path: 'items', message: `foodId ${foodId} does not exist or is not available` },
        ]);
      }
    }

    const orderId = await orderRepo.nextOrderId(tx);
    await orderRepo.createOrderRecord(tx, orderId, input.tableNumber, customerId);

    const lines = input.items.map((item) => {
      const menuItem = menuById.get(item.foodId)!;
      const priced = priceLine({ price: menuItem.price, quantity: item.quantity });
      return {
        foodItemId: menuItem.id,
        itemName: menuItem.name,
        itemCategory: menuItem.category,
        itemPrice: centsToDecimalString(priced.priceCents),
        quantity: item.quantity,
        subtotal: subtotalString(priced),
      };
    });
    await orderItemRepo.createOrderItems(tx, orderId, lines);

    return orderRepo.findOrderInTx(tx, orderId);
  });

  if (!row) throw new NotFoundError('Order');
  const dto = toOrder(row);
  logger.info(
    { event: 'ORDER_CREATED', orderId: dto.orderId, tableNumber: dto.tableNumber, itemCount: dto.items.length, total: dto.total },
    'order created',
  );
  // Post-commit domain event (Phase 11): AFTER the transaction has committed,
  // so dispatcher failures can never roll business state back (§11). Awaited
  // for deterministic notification writes; publish itself never rejects.
  await publish('restaurant.order.created', {
    orderId: dto.orderId,
    tableNumber: dto.tableNumber,
    itemCount: dto.items.length,
  });
  return dto;
}

/**
 * PUT /orders/:orderId/status — validated lifecycle transition (docs 07/15),
 * optimistic CAS (§29), and Java's table side effects (Main.java:312-319):
 * COMPLETED/CANCELLED free the table. Same-status resend = idempotent no-op.
 */
export async function setOrderStatus(orderId: string, input: SetOrderStatusInput): Promise<OrderDto> {
  const { row, from, changed } = await prisma.$transaction(async (tx) => {
    const order = await orderRepo.findOrderInTx(tx, orderId);
    if (!order) throw new NotFoundError('Order');

    assertTransition(order.status, input.status);
    if (input.status === 'COMPLETED' && order.status !== 'COMPLETED') {
      throw new OrderStatusTransitionError(order.status, input.status);
    }
    if (order.status === input.status) return { row: order, from: order.status, changed: false };

    const updated = await orderRepo.updateStatusIfCurrent(tx, orderId, order.status, input.status);
    if (!updated) throw new ConflictError('Order status was changed by another request');

    if (isTerminal(input.status)) await orderRepo.releaseTable(tx, order.tableNumber);

    return { row: await orderRepo.findOrderInTx(tx, orderId), from: order.status, changed: true };
  });

  if (!row) throw new NotFoundError('Order');
  const dto = toOrder(row);
  // No-op same-status resends publish nothing (no event → no notification).
  if (changed) {
    logger.info(
      { event: 'ORDER_STATUS_CHANGED', orderId: dto.orderId, status: dto.status, tableNumber: dto.tableNumber },
      'order status changed',
    );
    // Post-commit domain event (Phase 11) — see createOrder.
    await publish('restaurant.order.status_changed', {
      orderId: dto.orderId,
      tableNumber: dto.tableNumber,
      from,
      to: dto.status,
    });
  }
  return dto;
}
