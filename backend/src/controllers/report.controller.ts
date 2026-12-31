import type { RequestHandler } from 'express';
import * as reportService from '../services/report.service.js';

/**
 * Report endpoints keep the LEGACY raw shape (frontend/src/api/reports.ts):
 *   GET /reports/dashboard → {totalRevenue, totalOrders, activeOrdersCount,
 *                              availableTablesCount, totalTables}  (controller:
 *                              dashboard.controller.ts — this file documents
 *                              the family)
 *   GET /reports/sales     → JSON mirror of Java's console ReportService
 *                            (additive — doc 29 future #3, doc 19 option C)
 * Neither endpoint accepts input: no dates/filters exist (orders have no
 * timestamps). Thin HTTP adapters only — aggregation lives in the services.
 */

/** GET /api/v1/reports/sales */
export const salesHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await reportService.getSalesReport());
  } catch (err) {
    next(err);
  }
};
