import { prisma } from '../config/database.js';
import type { OrderStatus, Prisma } from '../generated/prisma/client.js';

/**
 * Order persistence — all writes take the interactive transaction client from
 * the service (transaction-compatible, §41). Business rules live in services.
 */
export type OrderWithItems = Prisma.OrderGetPayload<{ include: { items: true; payment: true } }>;

const withItems = { include: { items: true, payment: true } } as const;

export function listOrders(customerId?: number): Promise<OrderWithItems[]> {
  return prisma.order.findMany({ where: customerId === undefined ? {} : { customerId }, ...withItems });
}

export function findOrderById(orderId: string): Promise<OrderWithItems | null> {
  return prisma.order.findUnique({ where: { orderId }, ...withItems });
}

export function findOrderInTx(tx: Prisma.TransactionClient, orderId: string): Promise<OrderWithItems | null> {
  return tx.order.findUnique({ where: { orderId }, ...withItems });
}

/**
 * Atomic table assignment (Java createOrder guard, Main.java:258-264):
 * claim only when currently AVAILABLE — missing tables also yield count 0, so
 * missing and non-available share the single Java message via TableUnavailableError.
 * The conditional WHERE prevents two concurrent orders from claiming one table.
 */
export async function claimTable(tx: Prisma.TransactionClient, tableNumber: number): Promise<boolean> {
  const result = await tx.restaurantTable.updateMany({
    where: { tableNumber, status: 'AVAILABLE' },
    data: { status: 'OCCUPIED' },
  });
  return result.count === 1;
}

/** Java IdGenerator parity via Postgres sequence (starts at 1001 → ORD1001). */
export async function nextOrderId(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<[{ nextval: bigint }]>`SELECT nextval('order_id_seq')`;
  return `ORD${rows[0].nextval.toString()}`;
}

export function findMenuItems(tx: Prisma.TransactionClient, foodIds: number[]) {
  return tx.menuItem.findMany({ where: { id: { in: foodIds } } });
}

export function createOrderRecord(tx: Prisma.TransactionClient, orderId: string, tableNumber: number, customerId?: number) {
  return tx.order.create({ data: { orderId, tableNumber, status: 'PENDING', customerId } });
}

/**
 * Optimistic status update — succeeds only while the status is still what was
 * validated (concurrency guard, §29). count 0 ⇒ another request changed it first.
 */
export async function updateStatusIfCurrent(
  tx: Prisma.TransactionClient,
  orderId: string,
  currentStatus: OrderStatus,
  nextStatus: OrderStatus,
): Promise<boolean> {
  const result = await tx.order.updateMany({
    where: { orderId, status: currentStatus },
    data: { status: nextStatus },
  });
  return result.count === 1;
}

/**
 * Java terminal-transition side effect (Main.java:314,318): COMPLETED or
 * CANCELLED always frees the order's table — unconditional, exactly as Java.
 */
export async function releaseTable(tx: Prisma.TransactionClient, tableNumber: number): Promise<void> {
  await tx.restaurantTable.updateMany({
    where: { tableNumber },
    data: { status: 'AVAILABLE' },
  });
}
