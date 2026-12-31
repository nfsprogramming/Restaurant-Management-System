import { Router } from 'express';
import {
  getOrderFlowHandler,
  getFlowSummaryHandler,
} from '../controllers/order-flow.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { flowSummaryQuerySchema, orderIdParamsSchema } from '../validators/order.validators.js';

/**
 * Order Flow Intelligence routes (Novelty 3).
 *
 * Mounted at /orders BEFORE the order router so the static `/flow/*` prefix
 * can never be captured by GET /orders/:orderId (same mount-order discipline
 * as the billing/payment routers). Flow analysis is operational tooling for
 * the same audience as the kitchen board → ADMIN + STAFF; CUSTOMER gets 403
 * (customers track their order through the existing GET /orders/:id shape —
 * lifecycle analytics are staff-only, documented in docs/novelty-3/08-SECURITY.md).
 *
 *   GET /api/v1/orders/flow/summary?status&stage&minSeconds  — live board + history
 *   GET /api/v1/orders/flow/:orderId                         — one order's flow
 */
export const orderFlowRouter = Router();

orderFlowRouter.get(
  '/flow/summary',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: flowSummaryQuerySchema }),
  getFlowSummaryHandler,
);

orderFlowRouter.get(
  '/flow/:orderId',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: orderIdParamsSchema }),
  getOrderFlowHandler,
);
