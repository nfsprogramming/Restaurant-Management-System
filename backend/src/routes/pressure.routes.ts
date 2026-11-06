import { Router } from 'express';
import {
  getPressureComponentsHandler,
  getPressureExplanationHandler,
  getPressureHandler,
  getPressureHistoryHandler,
} from '../controllers/pressure.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import {
  pressureExplanationQuerySchema,
  pressureHistoryQuerySchema,
} from '../validators/pressure.validators.js';

/**
 * Queue Pressure Index routes (Novelty 9).
 *
 * Same audience as the operational intelligence it aggregates: ADMIN + STAFF.
 * CUSTOMER is excluded — the index exposes aggregate kitchen throughput,
 * order-flow delay and floor utilisation, which is operational staff data.
 *
 * Route order matters: the static /components, /explanation and /history
 * segments are declared before any parameterised path.
 */
export const pressureRouter = Router();

pressureRouter.get('/', authenticate, authorize('ADMIN', 'STAFF'), getPressureHandler);

pressureRouter.get(
  '/components',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  getPressureComponentsHandler,
);

pressureRouter.get(
  '/explanation',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: pressureExplanationQuerySchema }),
  getPressureExplanationHandler,
);

pressureRouter.get(
  '/history',
  authenticate,
  authorize('ADMIN'),
  validate({ query: pressureHistoryQuerySchema }),
  getPressureHistoryHandler,
);