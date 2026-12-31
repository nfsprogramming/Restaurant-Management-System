import { Router } from 'express';
import {
  createMenuItemHandler,
  deleteMenuItemHandler,
  getMenuItemHandler,
  listMenuHandler,
  updateMenuItemHandler,
} from '../controllers/menu.controller.js';
import {
  getItemDemandHandler,
  getMenuDemandHandler,
} from '../controllers/menu-demand.controller.js';
import { getSupplyIntelligenceHandler } from '../controllers/supply-intelligence.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { idParamsSchema } from '../validators/common.validators.js';
import { createMenuItemSchema, listMenuQuerySchema, updateMenuItemSchema } from '../validators/menu.validators.js';
import { supplyIntelligenceQuerySchema } from '../validators/supply-intelligence.validators.js';

/**
 * Menu routes:
 * - reads: any authenticated user (Java menu views are post-login; the
 *   frontend only calls them from authenticated pages)
 * - mutations: ADMIN only (doc 06 authorization matrix; Java manageMenu is
 *   inside the admin dashboard)
 *
 * Novelty 5 (Menu Demand Intelligence) adds two READ-ONLY analytics routes.
 * ORDERING IS LOAD-BEARING: `/demand` is declared before `/:id` so the literal
 * segment can never be captured as a menu id (which would 400 on the int param).
 *
 * Role matrix: ADMIN + STAFF, matching the kitchen board (doc 06). Demand
 * analytics are operational planning data (what to prep, when) rather than the
 * commercially sensitive sales report, which stays ADMIN-only at
 * GET /reports/sales.
 */
export const menuRouter = Router();

menuRouter.get('/', authenticate, validate({ query: listMenuQuerySchema }), listMenuHandler);
menuRouter.get('/demand', authenticate, authorize('ADMIN', 'STAFF'), getMenuDemandHandler);
menuRouter.get('/demand/:id', authenticate, authorize('ADMIN', 'STAFF'), validate({ params: idParamsSchema }), getItemDemandHandler);
// Novelty 6 — supply-chain capability declaration. Read-only: this feature
// computes no inventory metric because none is computable (no inventory,
// recipe, stock-movement, waste or supplier data exists — see
// docs/novelty-6/01-INVENTORY-DATA-AUDIT.md). Declared before /:id for the
// same ordering reason as /demand.
menuRouter.get(
  '/supply-intelligence',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: supplyIntelligenceQuerySchema }),
  getSupplyIntelligenceHandler,
);
menuRouter.get('/:id', authenticate, validate({ params: idParamsSchema }), getMenuItemHandler);
menuRouter.post('/', authenticate, authorize('ADMIN'), validate({ body: createMenuItemSchema }), createMenuItemHandler);
menuRouter.put(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  validate({ params: idParamsSchema, body: updateMenuItemSchema }),
  updateMenuItemHandler,
);
menuRouter.delete('/:id', authenticate, authorize('ADMIN'), validate({ params: idParamsSchema }), deleteMenuItemHandler);
