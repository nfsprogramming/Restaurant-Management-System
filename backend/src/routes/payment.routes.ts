import { Router } from 'express';
import { payOrderHandler } from '../controllers/payment.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { orderIdParamsSchema } from '../validators/order.validators.js';
import { payOrderSchema } from '../validators/payment.validators.js';

/**
 * Payment routes — keeps the EXACT legacy path `POST /orders/:orderId/pay`
 * (legacy routes.ts:139-159; frontend api/payments.ts calls the same path).
 *
 * RBAC per doc 06 matrix line 65 — "Process payment: ADMIN ✓ | STAFF ✓ |
 * CUSTOMER —" (same guard as line 86 "/payments/* → ADMIN, STAFF"). The
 * legacy API had NO auth on this route; doc 06 is the authoritative contract.
 * Customers pay at the counter (CustomerOrderPage: staff records it).
 *
 * Only {method} is accepted — amount/transactionId/status are server-owned
 * (Java has no payload fields; doc 14: "server: amount = total × 1.05").
 */
export const paymentRouter = Router();

paymentRouter.post(
  '/:orderId/pay',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: orderIdParamsSchema, body: payOrderSchema }),
  payOrderHandler,
);
