import { Router } from 'express';
import { getBillHandler } from '../controllers/billing.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { orderIdParamsSchema } from '../validators/order.validators.js';

/**
 * Billing routes — keeps the EXACT legacy path `GET /orders/:orderId/bill`
 * (doc 15: "Bills add gst, discount, finalTotal via GET /api/orders/:orderId/bill";
 * frontend api/billing.ts calls the same path).
 *
 * RBAC per doc 06 matrix line 64 — "Billing (view bill): ADMIN ✓ | STAFF ✓ |
 * CUSTOMER —" (frontend `/billing` route guard is ADMIN, STAFF). The legacy
 * API had NO auth on this route; doc 06 is the authoritative contract.
 *
 * Validation reuses the shared orderId schema (case-insensitive ORD id) —
 * the bill endpoint takes no other input: no billId/invoiceId/discount fields
 * exist in Java, so no billing-specific validator is warranted (§61: adapt to
 * the actual architecture, do not duplicate).
 */
export const billingRouter = Router();

billingRouter.get(
  '/:orderId/bill',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: orderIdParamsSchema }),
  getBillHandler,
);
