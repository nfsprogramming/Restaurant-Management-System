import { Router } from 'express';
import {
  getAttentionHandler,
  getChangesHandler,
  getCommandCenterHandler,
} from '../controllers/command-center.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import {
  attentionQuerySchema,
  changesQuerySchema,
  commandCenterQuerySchema,
} from '../validators/command-center.validators.js';

/**
 * Command Center routes (Novelty 10).
 *
 * Same audience as the intelligence it aggregates: ADMIN + STAFF. The snapshot
 * exposes aggregate kitchen throughput, order-flow delay, floor utilisation and
 * outstanding bill values, all of which are operational staff data, so
 * CUSTOMER is excluded here exactly as it is on /kitchen/load and /orders/flow.
 */
export const commandCenterRouter = Router();

commandCenterRouter.get(
  '/',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: commandCenterQuerySchema }),
  getCommandCenterHandler,
);

commandCenterRouter.get(
  '/attention',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: attentionQuerySchema }),
  getAttentionHandler,
);

commandCenterRouter.get(
  '/changes',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: changesQuerySchema }),
  getChangesHandler,
);