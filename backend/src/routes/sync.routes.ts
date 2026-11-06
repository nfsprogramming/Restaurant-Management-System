import { Router } from 'express';
import { syncHandler, syncCapabilitiesHandler } from '../controllers/sync.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { syncBatchSchema } from '../validators/sync.validators.js';

/**
 * Offline sync routes (Novelty 8).
 *
 * NOTE on authorization: unlike other routers there is no `authorize(...)` on
 * the batch endpoint — deliberately. A batch can mix operations with DIFFERENT
 * role rules (order.create allows CUSTOMER, order.setStatus does not), so a
 * single route-level role gate would either be too loose or too strict. The
 * check happens per operation inside sync.service.ts against the same role
 * sets the REST routes declare.
 */
export const syncRouter = Router();

syncRouter.post('/', authenticate, validate({ body: syncBatchSchema }), syncHandler);

syncRouter.get('/capabilities', authenticate, syncCapabilitiesHandler);