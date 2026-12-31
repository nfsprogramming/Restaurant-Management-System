import type { Prisma } from '../generated/prisma/client.js';

/**
 * Order item persistence. Items are only ever created together with their
 * order (Java has no add/edit/remove-item endpoints — docs 15/30).
 * Columns carry the order-time menu snapshot (name/category/price) with
 * onDelete: SetNull back-references to keep history after menu deletions.
 */
export interface OrderItemRowInput {
  foodItemId: number;
  itemName: string;
  itemCategory: string;
  itemPrice: string;
  quantity: number;
  subtotal: string;
}

export async function createOrderItems(
  tx: Prisma.TransactionClient,
  orderId: string,
  lines: OrderItemRowInput[],
): Promise<void> {
  if (lines.length === 0) return;
  await tx.orderItem.createMany({
    data: lines.map((line) => ({
      orderId,
      foodItemId: line.foodItemId,
      itemName: line.itemName,
      itemCategory: line.itemCategory,
      itemPrice: line.itemPrice,
      quantity: line.quantity,
      subtotal: line.subtotal,
    })),
  });
}
