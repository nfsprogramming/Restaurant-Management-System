import { Router } from 'express';
import {
  askCopilotHandler,
  copilotCapabilitiesHandler,
} from '../controllers/copilot.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { copilotQuerySchema } from '../validators/copilot.validators.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

/**
 * Copilot routes (Novelty 7).
 *
 * ADMIN + STAFF only. The copilot reads kitchen throughput, floor occupancy,
 * order-flow delay and demand analytics, all of which are operational staff
 * data — the same audience as /kitchen/load and /orders/flow.
 *
 * It is POST because the question can be long, but it is NOT a write: no tool
 * in the registry mutates anything, and a mutating request is refused in the
 * service before any tool runs.
 */
export const copilotRouter = Router();

/**
 * A copilot turn can touch several services, so it gets its own tighter budget
 * rather than sharing the login limiter's window.
 */
const copilotRateLimiter = createRateLimiter({ windowMs: 60_000, limit: 30 });

copilotRouter.post(
  '/',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  copilotRateLimiter,
  validate({ body: copilotQuerySchema }),
  askCopilotHandler,
);

copilotRouter.get(
  '/capabilities',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  copilotCapabilitiesHandler,
);