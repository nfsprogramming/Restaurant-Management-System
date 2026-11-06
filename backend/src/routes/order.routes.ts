import { Router } from 'express';
import {
  createOrderHandler,
  getOrderHandler,
  listOrdersHandler,
  setOrderStatusHandler,
} from '../controllers/order.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createOrderSchema, orderIdParamsSchema, setOrderStatusSchema } from '../validators/order.validators.js';

/**
 * Order routes (doc 06 matrix + Java dashboards):
 * - reads: any authenticated role (Java customer dashboard: "View All Orders")
 * - create: STAFF + CUSTOMER (Java admin dashboard has NO create-order option — doc 06 "—")
 * - status change: ADMIN + STAFF (doc 06 "Orders — status update"; customer "—")
 */
export const orderRouter = Router();

orderRouter.get('/', authenticate, listOrdersHandler);
orderRouter.get('/:orderId', authenticate, validate({ params: orderIdParamsSchema }), getOrderHandler);
orderRouter.post('/', authenticate, authorize('STAFF', 'CUSTOMER'), validate({ body: createOrderSchema }), createOrderHandler);
orderRouter.put(
  '/:orderId/status',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: orderIdParamsSchema, body: setOrderStatusSchema }),
  setOrderStatusHandler,
);
