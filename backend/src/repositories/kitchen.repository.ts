import { prisma } from '../config/database.js';
import type { OrderStatus } from '../generated/prisma/client.js';
import type { OrderWithItems } from './order.repository.js';

/**
 * Kitchen queue persistence. Java has NO kitchen entity — the queue IS the
 * Order table (class inventory: Main/Order/OrderItem/OrderService/… only; docs
 * 13/15: board data = GET /api/orders). One indexed query fetches the filtered
 * orders with their items (no N+1, §51). Ordering is done BY THE DATABASE on
 * orderId (§10): fixed-width ORD<counter> ids sort in insertion order; the
 * 4→5 digit boundary (ORD10000+) is the documented edge case.
 */
export function listKitchenOrders(statuses: readonly OrderStatus[]): Promise<OrderWithItems[]> {
  return prisma.order.findMany({
    where: { status: { in: [...statuses] } },
    orderBy: { orderId: 'asc' },
    include: { items: true, payment: true },
  });
}
