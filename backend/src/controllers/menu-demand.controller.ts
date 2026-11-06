import type { RequestHandler } from 'express';
import * as menuDemandService from '../services/menu-demand.service.js';
import { NotFoundError } from '../errors/AppError.js';

/**
 * Menu-demand endpoints (Novelty 5) — thin, read-only, analytics-only.
 *
 *   GET /api/v1/menu/demand        → aggregate demand, readiness envelope
 *   GET /api/v1/menu/demand/:foodId→ single item inside the same envelope
 *
 * There is deliberately NO write endpoint. This feature never changes a price,
 * never disables an item and never makes a purchasing decision — those stay
 * human actions on the existing menu endpoints (ADMIN-only).
 */
export const getMenuDemandHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await menuDemandService.getMenuDemand());
  } catch (err) {
    next(err);
  }
};

export const getItemDemandHandler: RequestHandler = async (req, res, next) => {
  try {
    const foodId = Number(req.params.id);
    const result = await menuDemandService.getItemDemand(foodId);
    if (!result.item) throw new NotFoundError('MenuItem');
    res.json(result);
  } catch (err) {
    next(err);
  }
};