import { Router } from 'express';
import { listCategoriesHandler } from '../controllers/category.controller.js';
import { authenticate } from '../middleware/authenticate.js';

/** Derived, read-only category names — no CRUD (Java has no Category entity). */
export const categoryRouter = Router();

categoryRouter.get('/', authenticate, listCategoriesHandler);
