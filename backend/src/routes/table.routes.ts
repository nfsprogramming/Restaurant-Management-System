import { Router } from 'express';
import {
  createTableHandler,
  deleteTableHandler,
  getTableHandler,
  listTablesHandler,
  setTableStatusHandler,
  updateTableHandler,
} from '../controllers/table.controller.js';
import {
  getSingleTableAllocationHandler,
  getTableAllocationHandler,
} from '../controllers/table-allocation.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createTableSchema, listTablesQuerySchema, setTableStatusSchema, tableNumberParamsSchema, updateTableSchema } from '../validators/table.validators.js';
import { tableAllocationQuerySchema } from '../validators/table-allocation.validators.js';

/**
 * Table routes (doc 06 matrix + Java console):
 * - reads: any authenticated role (customer checkout lists AVAILABLE tables)
 * - status change: ADMIN + STAFF (doc 06: "Tables — change status" both roles;
 *   Java console gates this behind the admin dashboard — documented difference)
 * - create: ADMIN (Java console manageTables is admin-only)
 *
 * Novelty 4 (Smart Table Allocation) adds two READ-ONLY advisory routes.
 * ORDERING IS LOAD-BEARING: they are declared before `/:tableNumber` so the
 * literal "allocation" segment can never be captured as a table number (which
 * would 400 on the int param instead of returning recommendations).
 * Role matrix follows the kitchen board (doc 06): allocation is operator
 * tooling, so ADMIN + STAFF only — a CUSTOMER listing tables for checkout
 * keeps using GET /tables.
 */
export const tableRouter = Router();

tableRouter.get('/', authenticate, validate({ query: listTablesQuerySchema }), listTablesHandler);
// Novelty 4 — advisory recommendations. Read-only; assignment stays elsewhere.
tableRouter.get(
  '/allocation',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: tableAllocationQuerySchema }),
  getTableAllocationHandler,
);
tableRouter.get(
  '/allocation/:tableNumber',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: tableNumberParamsSchema, query: tableAllocationQuerySchema }),
  getSingleTableAllocationHandler,
);
tableRouter.get('/:tableNumber', authenticate, validate({ params: tableNumberParamsSchema }), getTableHandler);
tableRouter.post('/', authenticate, authorize('ADMIN'), validate({ body: createTableSchema }), createTableHandler);
tableRouter.put(
  '/:tableNumber/status',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ params: tableNumberParamsSchema, body: setTableStatusSchema }),
  setTableStatusHandler,
);
tableRouter.put(
  '/:tableNumber',
  authenticate,
  authorize('ADMIN'),
  validate({ params: tableNumberParamsSchema, body: updateTableSchema }),
  updateTableHandler,
);
tableRouter.delete(
  '/:tableNumber',
  authenticate,
  authorize('ADMIN'),
  validate({ params: tableNumberParamsSchema }),
  deleteTableHandler,
);
