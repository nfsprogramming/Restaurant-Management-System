import type { RequestHandler } from 'express';
import * as menuService from '../services/menu.service.js';
import type { CreateMenuItemInput, ListMenuQuery, UpdateMenuItemInput } from '../validators/menu.validators.js';
import { listMenuQuerySchema } from '../validators/menu.validators.js';

/**
 * Menu endpoints deliberately keep the LEGACY response shapes of the
 * original in-memory API (frontend contract in frontend/src/api/menu.ts):
 *   GET /menu        → raw MenuItem[]      (price as JSON number)
 *   POST /menu       → the created item    (200, Java parity)
 *   GET /menu/:id    → the item
 *   PUT /menu/:id    → the updated item
 *   DELETE /menu/:id → {success:true}
 */

/** GET /api/v1/menu */
export const listMenuHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = listMenuQuerySchema.parse(req.query) as ListMenuQuery;
    res.json(await menuService.listMenuItems(query));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/menu/:id */
export const getMenuItemHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await menuService.getMenuItemById(Number(req.params.id)));
  } catch (err) {
    next(err);
  }
};

/** POST /api/v1/menu — accepts optional client-supplied id (Java console parity). */
export const createMenuItemHandler: RequestHandler = async (req, res, next) => {
  try {
    const input = req.body as CreateMenuItemInput;
    res.json(await menuService.createMenuItem(input));
  } catch (err) {
    next(err);
  }
};

/** PUT /api/v1/menu/:id — partial update (Node improvement; Java service supports it). */
export const updateMenuItemHandler: RequestHandler = async (req, res, next) => {
  try {
    const input = req.body as UpdateMenuItemInput;
    res.json(await menuService.updateMenuItem(Number(req.params.id), input));
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/v1/menu/:id — hard delete, {success:true} legacy shape. */
export const deleteMenuItemHandler: RequestHandler = async (req, res, next) => {
  try {
    await menuService.deleteMenuItem(Number(req.params.id));
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
