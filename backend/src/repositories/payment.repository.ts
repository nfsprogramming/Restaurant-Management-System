import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PaymentMethodValue } from '../validators/payment.validators.js';

/**
 * Payment persistence — Java never stored Payment objects (the console flow
 * only prints a TXN id, Main.java:771), but the legacy API does:
 * `payments.push({transactionId, orderId, amount, method})` (routes.ts:149).
 * One payment per order is enforced by the `orderId @unique` column plus the
 * order-completed guard in the service (legacy could only pay once because
 * paying sets the order COMPLETED).
 */
export type PaymentRow = Prisma.PaymentGetPayload<object>;

export interface CreatePaymentInput {
  transactionId: string;
  orderId: string;
  /** Decimal(10,2) as a plain string — never a float (§12). */
  amount: string;
  method: PaymentMethodValue;
  handledBy?: string;
}

/**
 * Java IdGenerator parity via Postgres sequence (starts at 10001 → TXN10001).
 * Java: transactionCounter = 10000; "TXN" + (++counter) (Main.java:495-504).
 * nextval is concurrency-safe — no collision retry needed.
 */
export async function nextTransactionId(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<[{ nextval: bigint }]>`SELECT nextval('payment_txn_seq')`;
  return `TXN${rows[0].nextval.toString()}`;
}

export function createPayment(tx: Prisma.TransactionClient, input: CreatePaymentInput) {
  return tx.payment.create({ data: input });
}

export function findPaymentByOrderId(orderId: string): Promise<PaymentRow | null> {
  return prisma.payment.findUnique({ where: { orderId } });
}

export function findPaymentByTransactionId(transactionId: string): Promise<PaymentRow | null> {
  return prisma.payment.findUnique({ where: { transactionId } });
}
