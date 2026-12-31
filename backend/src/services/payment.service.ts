import { logger } from '../config/logger.js';
import { prisma } from '../config/database.js';
import { PaymentNotAllowedError, NotFoundError } from '../errors/AppError.js';
import { toOrder, toPayment, projectOrderItems, type OrderDto, type PaymentDto } from '../models/dto.js';
import * as orderRepo from '../repositories/order.repository.js';
import * as paymentRepo from '../repositories/payment.repository.js';
import { computeBillFromCents } from './billing-calculation.service.js';
import { publish } from './event.service.js';
import { centsToDecimalString } from '../utils/money.js';
import type { PaymentMethodValue } from '../validators/payment.validators.js';

/**
 * Legacy pay response — api/src/routes.ts:155 `res.json({ success: true,
 * payment, order })` (frontend PayResponse type consumes exactly these keys).
 */
export interface PayResponseDto {
  success: true;
  payment: PaymentDto;
  order: OrderDto;
}

/**
 * POST /orders/:orderId/pay — full Java/legacy payment flow, one transaction.
 *
 * Java (handlePayment Main.java:339-355 + PaymentService 739-776) and legacy
 * (routes.ts:139-159) behavior preserved exactly:
 *   - guard: order exists AND status !== COMPLETED, else the single legacy
 *     400 'Invalid order or already paid' (routes.ts:141,157 — same 400 for
 *     an unknown order)
 *   - amount: SERVER-side `total × 1.05` (routes.ts:142) — computed here as
 *     the Phase 8 bill finalTotal, which tests prove equals round(total×1.05).
 *     Client bodies are never read for money (§7/§61).
 *   - method: validated Java enum CASH | UPI | CARD (Main.java:733-737)
 *   - payment row persisted (legacy payments.push, routes.ts:149)
 *   - order → COMPLETED from ANY current status (routes.ts:151; doc 07 line 61:
 *     "/pay accepts an order in any status except COMPLETED — including
 *     CANCELLED"). This deliberately BYPASSES the docs 07 transition matrix
 *     enforced by PUT /orders/:id/status — payment is its own path.
 *   - table → AVAILABLE unconditionally (routes.ts:152-153, Main.java:351)
 *
 * Concurrency: the status CAS (`updateStatusIfCurrent`) + Payment.orderId
 * @unique make double-payment impossible — the loser's updateMany matches 0
 * rows and its whole transaction (payment insert included) rolls back.
 */
export async function payOrder(
  orderId: string,
  method: PaymentMethodValue,
  handledBy?: string,
): Promise<PayResponseDto> {
  const result = await prisma.$transaction(async (tx) => {
    const order = await orderRepo.findOrderInTx(tx, orderId);
    if (!order || order.status === 'COMPLETED' || order.status === 'CANCELLED') throw new PaymentNotAllowedError();

    // Server-authoritative amount: the Phase 8 bill math, never client input.
    const { totalCents } = projectOrderItems(order.items);
    const amountCents = computeBillFromCents(totalCents).finalTotalCents;

    // CAS first: the second concurrent payer matches 0 rows → 400 + rollback.
    const completed = await orderRepo.updateStatusIfCurrent(tx, orderId, order.status, 'COMPLETED');
    if (!completed) throw new PaymentNotAllowedError();

    const transactionId = await paymentRepo.nextTransactionId(tx);
    const payment = await paymentRepo.createPayment(tx, {
      transactionId,
      orderId,
      amount: centsToDecimalString(amountCents),
      method,
      handledBy,
    });

    await orderRepo.releaseTable(tx, order.tableNumber);

    const updated = await orderRepo.findOrderInTx(tx, orderId);
    if (!updated) throw new NotFoundError('Order');
    return { payment, order: updated };
  });

  const payment = toPayment(result.payment);
  const order = toOrder(result.order);
  logger.info(
    { event: 'PAYMENT_COMPLETED', transactionId: payment.transactionId, orderId, method, amount: payment.amount },
    'payment processed',
  );
  // Post-commit domain event (Phase 11): payment is its own path — it does
  // NOT go through setOrderStatus, so PAYMENT_SUCCESS is the only status-
  // change event emitted here (no double notification, §51 matrix).
  await publish('restaurant.payment.success', {
    orderId,
    transactionId: payment.transactionId,
    method,
    amount: payment.amount,
  });
  return { success: true, payment, order };
}
