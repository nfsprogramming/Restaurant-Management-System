import { z } from 'zod';

/**
 * Order domain validation — Java + docs 07/15 rules only:
 * - OrderStatus is EXACTLY the Java enum (6 values).
 * - Payload mirrors legacy POST /api/orders { tableNumber, items: [{foodId, quantity}] }.
 * - No price/tax/discount/total/status/customer fields are ever accepted (server authority).
 * - quantity: Java requires qty > 0; 999 cap keeps price×qty inside Decimal(10,2).
 */
export const orderStatusSchema = z.enum(['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED']);
export type OrderStatusValue = z.infer<typeof orderStatusSchema>;

/** Java OrderService.getOrder matches ORD ids case-insensitively (equalsIgnoreCase). */
export const orderIdParamsSchema = z.object({
  orderId: z
    .string({ error: 'orderId must be a string' })
    .regex(/^ord\d{1,10}$/i, 'orderId must look like ORD1001')
    .transform((value) => value.toUpperCase()),
});
export type OrderIdParams = z.infer<typeof orderIdParamsSchema>;

export const orderItemInputSchema = z.object({
  foodId: z
    .number({ error: 'foodId must be a number' })
    .int('foodId must be an integer')
    .min(1, 'foodId must be at least 1'),
  quantity: z
    .number({ error: 'quantity must be a number' })
    .int('quantity must be an integer')
    .min(1, 'quantity must be at least 1')
    .max(999, 'quantity must be at most 999'),
});
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

/** Legacy contract: items is a required array (may be empty — Java console can produce empty orders). */
export const createOrderSchema = z.object({
  tableNumber: z
    .number({ error: 'tableNumber must be a number' })
    .int('tableNumber must be an integer')
    .min(1, 'tableNumber must be at least 1')
    .max(9999, 'tableNumber must be at most 9999'),
  items: z.array(orderItemInputSchema),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const setOrderStatusSchema = z.object({
  status: orderStatusSchema,
});
export type SetOrderStatusInput = z.infer<typeof setOrderStatusSchema>;

/** Novelty 3 — smart filters for the order-flow summary (supported dimensions only). */
export const flowStageSchema = z.enum(['queue', 'preparation', 'serving', 'settlement']).optional();

export const flowSummaryQuerySchema = z.object({
  status: z.enum(['PENDING', 'PREPARING', 'READY', 'SERVED']).optional(),
  stage: flowStageSchema,
  minSeconds: z.coerce.number().int().min(0).max(86_400).optional(),
});
export type FlowSummaryQuery = z.infer<typeof flowSummaryQuerySchema>;
