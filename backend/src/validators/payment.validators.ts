import { z } from 'zod';

/**
 * Payment domain validation — Java + docs 07/14 rules only:
 * - PaymentMethod is EXACTLY the Java enum CASH | UPI | CARD (Main.java:733-737)
 *   and the frontend contract (types.ts PAYMENT_METHODS); doc 14 line 47:
 *   "API doesn't validate but contract is fixed" — the migration enforces the
 *   fixed contract server-side (same treatment as every other enum).
 * - Body is ONLY {method}. amount/transactionId/status/orderId are NEVER
 *   accepted: the amount is the server-computed bill finalTotal (doc 14
 *   "Payment amount — server"), the transaction id comes from a DB sequence
 *   (Java IdGenerator), and no payment status field exists (§7/§61).
 */
export const paymentMethodSchema = z.enum(['CASH', 'UPI', 'CARD']);
export type PaymentMethodValue = z.infer<typeof paymentMethodSchema>;

export const payOrderSchema = z.object({
  method: paymentMethodSchema,
});
export type PayOrderInput = z.infer<typeof payOrderSchema>;
