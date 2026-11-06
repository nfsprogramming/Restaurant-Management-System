import type { RequestHandler } from 'express';
import * as categoryService from '../services/category.service.js';
import { successResponse } from '../utils/response.js';

/** GET /api/v1/categories — derived distinct names, envelope shape (new API). */
export const listCategoriesHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(successResponse(await categoryService.listCategories()));
  } catch (err) {
    next(err);
  }
};
