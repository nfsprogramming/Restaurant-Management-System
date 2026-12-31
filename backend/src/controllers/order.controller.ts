import type { RequestHandler } from 'express';
import * as orderService from '../services/order.service.js';
import type { CreateOrderInput, SetOrderStatusInput } from '../validators/order.validators.js';

/**
 * Order endpoints keep the LEGACY raw shapes of the original API
 * (frontend/src/api/orders.ts):
 *   GET    /orders                    → raw Order[] (insertion order)
 *   GET    /orders/:orderId           → the order (additive; Java getOrder exists internally)
 *   POST   /orders                    → 200 the created order (legacy returns 200, not 201)
 *   PUT    /orders/:orderId/status    → the updated order
 * Item CRUD, DELETE, pagination, filters and timestamps do not exist (Java/docs 15).
 */

/** GET /api/v1/orders */
export const listOrdersHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await orderService.listOrders(req.user));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/orders/:orderId */
export const getOrderHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await orderService.getOrder(String(req.params.orderId), req.user));
  } catch (err) {
    next(err);
  }
};

/** POST /api/v1/orders — body already validated+stripped (no client prices/totals/status). */
export const createOrderHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await orderService.createOrder(req.body as CreateOrderInput, req.user));
  } catch (err) {
    next(err);
  }
};

/** PUT /api/v1/orders/:orderId/status */
export const setOrderStatusHandler: RequestHandler = async (req, res, next) => {
  try {
    const input = req.body as SetOrderStatusInput;
    res.json(await orderService.setOrderStatus(String(req.params.orderId), input));
  } catch (err) {
    next(err);
  }
};
