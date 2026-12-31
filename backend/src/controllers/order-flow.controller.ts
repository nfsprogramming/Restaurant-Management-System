import type { RequestHandler } from 'express';
import * as orderFlowService from '../services/order-flow.service.js';
import { flowSummaryQuerySchema, type FlowSummaryQuery } from '../validators/order.validators.js';

/**
 * Order Flow Intelligence handlers (Novelty 3). Thin, like every controller:
 * all lifecycle extraction, duration math, bottleneck detection, historical
 * comparison and explanation generation live in order-flow.service.ts.
 */

/** GET /api/v1/orders/flow/summary — live active-order flows + historical baseline. */
export const getFlowSummaryHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = flowSummaryQuerySchema.parse(req.query) as FlowSummaryQuery;
    res.json(await orderFlowService.getFlowSummary(query));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/orders/flow/:orderId — one order's timeline, stages and bottleneck. */
export const getOrderFlowHandler: RequestHandler = async (req, res, next) => {
  try {
    const { orderId } = req.params as { orderId: string };
    res.json(await orderFlowService.getOrderFlow(orderId));
  } catch (err) {
    next(err);
  }
};
