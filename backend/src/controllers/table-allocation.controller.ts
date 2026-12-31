import type { RequestHandler } from 'express';
import * as allocationService from '../services/table-allocation.service.js';
import { tableAllocationQuerySchema, type TableAllocationQuery } from '../validators/table-allocation.validators.js';
import { tableNumberParamsSchema } from '../validators/table.validators.js';

/**
 * Table-allocation endpoints (Novelty 4) — thin, read-only, advisory.
 *
 *   GET /api/v1/tables/allocation?partySize=N
 *        → ranked candidates + rejected tables + full method disclosure
 *   GET /api/v1/tables/allocation/:tableNumber?partySize=N
 *        → single-table suitability (Digital Twin table card)
 *
 * There is deliberately NO POST/PUT here. Assignment authority stays with
 * POST /orders (transactional claim) and PUT /tables/:n/status; a
 * recommendation endpoint that could itself assign would duplicate — and
 * eventually diverge from — the authoritative business rules.
 */

/** GET /api/v1/tables/allocation */
export const getTableAllocationHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = tableAllocationQuerySchema.parse(req.query) as TableAllocationQuery;
    res.json(await allocationService.getAllocation(query.partySize));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/tables/allocation/:tableNumber */
export const getSingleTableAllocationHandler: RequestHandler = async (req, res, next) => {
  try {
    const params = tableNumberParamsSchema.parse(req.params);
    const query = tableAllocationQuerySchema.parse(req.query) as TableAllocationQuery;
    res.json(await allocationService.getTableAllocation(params.tableNumber, query.partySize));
  } catch (err) {
    next(err);
  }
};