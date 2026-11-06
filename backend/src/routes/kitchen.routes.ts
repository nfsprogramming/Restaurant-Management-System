import { Router } from 'express';
import {
  getKitchenLoadHandler,
  getKitchenModelHandler,
  listKitchenOrdersHandler,
} from '../controllers/kitchen.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { kitchenOrdersQuerySchema } from '../validators/kitchen.validators.js';

/**
 * Kitchen routes — doc 06 matrix:
 *   "Kitchen board | ADMIN ✓ | STAFF ✓ | CUSTOMER — | /kitchen guard: ADMIN, STAFF"
 * Customers track orders through GET /orders instead (no owner field exists,
 * but the board itself is staff-only per doc 06).
 *
 * Novelty 2 predictions are operational tooling for the same audience as the
 * board → ADMIN + STAFF on /load; model internals/diagnostics (ML readiness
 * gate) are admin-scoped → /load/model is ADMIN only. No retrain endpoint
 * exists: training is not part of this application (docs/novelty-2/04).
 */
export const kitchenRouter = Router();

kitchenRouter.get(
  '/orders',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: kitchenOrdersQuerySchema }),
  listKitchenOrdersHandler,
);

kitchenRouter.get('/load', authenticate, authorize('ADMIN', 'STAFF'), getKitchenLoadHandler);

kitchenRouter.get('/load/model', authenticate, authorize('ADMIN'), getKitchenModelHandler);
