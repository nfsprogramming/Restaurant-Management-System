import type { RequestHandler } from 'express';
import * as kitchenService from '../services/kitchen.service.js';
import * as kitchenPredictionService from '../services/kitchen-prediction.service.js';
import { kitchenOrdersQuerySchema, type KitchenOrdersQuery } from '../validators/kitchen.validators.js';

/**
 * Kitchen endpoints (doc 06 "Kitchen board" row: ADMIN ✓ / STAFF ✓ / CUSTOMER —):
 *   GET /kitchen/orders → raw Order[] (legacy shape, DB-ordered, status-filtered)
 *   GET /kitchen/load   → current load + baseline prediction + explanations
 *                         (Novelty 2; same role matrix as the board — operators)
 *   GET /kitchen/load/model → ADMIN-only model diagnostics (version, ML gate)
 *
 * Deliberately thin and additive — Java has no /kitchen routes (its "kitchen"
 * is the console manageOrders menu). Status transitions are NOT duplicated
 * here: PUT /orders/:orderId/status remains the single transition API.
 * No station/priority/item-status/notes endpoints exist (Java has none).
 * There is deliberately NO retrain endpoint: no training pipeline exists in
 * this application (docs/novelty-2/04-MODEL-TRAINING.md).
 */

/** GET /api/v1/kitchen/orders */
export const listKitchenOrdersHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = kitchenOrdersQuerySchema.parse(req.query) as KitchenOrdersQuery;
    res.json(await kitchenService.listKitchenQueue(query));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/kitchen/load — current load + prediction + explanation aggregate. */
export const getKitchenLoadHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await kitchenPredictionService.getKitchenLoad());
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/kitchen/load/model — ADMIN-only: model version + ML readiness gate. */
export const getKitchenModelHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await kitchenPredictionService.getKitchenModelStatus());
  } catch (err) {
    next(err);
  }
};
