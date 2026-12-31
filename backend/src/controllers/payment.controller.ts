import type { RequestHandler } from 'express';
import * as paymentService from '../services/payment.service.js';
import type { PayOrderInput } from '../validators/payment.validators.js';

/**
 * Payment endpoints keep the LEGACY raw shape (frontend/src/api/payments.ts):
 *   POST /orders/:orderId/pay {method} → {success, payment, order}
 * Single endpoint by design: Java/legacy expose NO payment retrieval, listing,
 * confirmation, cancellation, or refund routes (doc 14: "no payment history
 * API"). The controller is a thin HTTP adapter — all rules live in
 * payment.service (§14: no business logic here).
 */

/** POST /api/v1/orders/:orderId/pay */
export const payOrderHandler: RequestHandler = async (req, res, next) => {
  try {
    const { method } = req.body as PayOrderInput;
    res.json(await paymentService.payOrder(String(req.params.orderId), method, req.user?.username));
  } catch (err) {
    next(err);
  }
};
